// Package speech transcribes speech with Whisper base and Silero VAD through
// sherpa-onnx-c-api.dll. No cgo: purego calls the DLL directly. Port of ai/speech.js.
package speech

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"unicode/utf16"
	"unsafe"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/windows"
)

// Line is one caption line. T0 and T1 are seconds.
type Line struct {
	T0   float64 `json:"t0"`
	T1   float64 `json:"t1"`
	Text string  `json:"text"`
}

// Engine holds the loaded DLL, one recogniser per model dir and language, and the C functions.
// ponytail: no Close. Recognisers and the DLL live until the process exits; add Close with
// SherpaOnnxDestroyOfflineRecognizer and FreeLibrary when a caller needs to unload.
type Engine struct {
	mu   sync.Mutex
	api  api
	recs map[string]unsafe.Pointer
}

var langRe = regexp.MustCompile(`^[a-z]{0,3}$`)

// api holds the C functions. Handles are opaque C pointers.
type api struct {
	createRecognizer  func(cfg *recognizerConfig) unsafe.Pointer
	createStream      func(rec unsafe.Pointer) unsafe.Pointer
	destroyStream     func(st unsafe.Pointer)
	acceptWaveform    func(st unsafe.Pointer, sampleRate int32, samples *float32, n int32)
	decode            func(rec, st unsafe.Pointer)
	resultJSON        func(st unsafe.Pointer) unsafe.Pointer
	destroyResultJSON func(js unsafe.Pointer)
	createVad         func(cfg *vadConfig, bufferSeconds float32) unsafe.Pointer
	destroyVad        func(vad unsafe.Pointer)
	vadAccept         func(vad unsafe.Pointer, samples *float32, n int32)
	vadEmpty          func(vad unsafe.Pointer) int32
	vadFront          func(vad unsafe.Pointer) unsafe.Pointer
	vadPop            func(vad unsafe.Pointer)
	vadFlush          func(vad unsafe.Pointer)
	destroySegment    func(seg unsafe.Pointer)
}

// Open loads sherpa-onnx-c-api.dll from dllDir. onnxruntime.dll must sit beside it.
func Open(dllDir string) (*Engine, error) {
	dir, err := filepath.Abs(dllDir)
	if err != nil {
		return nil, err
	}
	h, err := windows.LoadLibraryEx(filepath.Join(dir, "sherpa-onnx-c-api.dll"), 0, windows.LOAD_WITH_ALTERED_SEARCH_PATH)
	if err != nil {
		return nil, fmt.Errorf("speech: load dll: %w", err)
	}
	e := &Engine{recs: map[string]unsafe.Pointer{}}
	procs := []struct {
		fn   any
		name string
	}{
		{&e.api.createRecognizer, "SherpaOnnxCreateOfflineRecognizer"},
		{&e.api.createStream, "SherpaOnnxCreateOfflineStream"},
		{&e.api.destroyStream, "SherpaOnnxDestroyOfflineStream"},
		{&e.api.acceptWaveform, "SherpaOnnxAcceptWaveformOffline"},
		{&e.api.decode, "SherpaOnnxDecodeOfflineStream"},
		{&e.api.resultJSON, "SherpaOnnxGetOfflineStreamResultAsJson"},
		{&e.api.destroyResultJSON, "SherpaOnnxDestroyOfflineStreamResultJson"},
		{&e.api.createVad, "SherpaOnnxCreateVoiceActivityDetector"},
		{&e.api.destroyVad, "SherpaOnnxDestroyVoiceActivityDetector"},
		{&e.api.vadAccept, "SherpaOnnxVoiceActivityDetectorAcceptWaveform"},
		{&e.api.vadEmpty, "SherpaOnnxVoiceActivityDetectorEmpty"},
		{&e.api.vadFront, "SherpaOnnxVoiceActivityDetectorFront"},
		{&e.api.vadPop, "SherpaOnnxVoiceActivityDetectorPop"},
		{&e.api.vadFlush, "SherpaOnnxVoiceActivityDetectorFlush"},
		{&e.api.destroySegment, "SherpaOnnxDestroySpeechSegment"},
	}
	for _, p := range procs {
		addr, err := windows.GetProcAddress(h, p.name)
		if err != nil {
			windows.FreeLibrary(h)
			return nil, fmt.Errorf("speech: %s: %w", p.name, err)
		}
		purego.RegisterFunc(p.fn, addr)
	}
	return e, nil
}

// Transcribe runs Silero VAD over 16 kHz mono samples, decodes each speech segment with
// Whisper base and splits the text into caption lines. Empty language means detect.
func (e *Engine) Transcribe(modelDir string, samples []float32, language string) ([]Line, error) {
	if !langRe.MatchString(language) {
		return nil, fmt.Errorf("speech: language %q must match ^[a-z]{0,3}$", language)
	}
	e.mu.Lock()
	defer e.mu.Unlock()

	rec, err := e.recognizer(modelDir, language)
	if err != nil {
		return nil, err
	}
	vad, err := e.newVad(modelDir)
	if err != nil {
		return nil, err
	}
	defer e.api.destroyVad(vad)

	res := []Line{}
	drain := func() error {
		for e.api.vadEmpty(vad) == 0 {
			seg := e.api.vadFront(vad)
			if seg == nil {
				return errors.New("speech: vad front returned nil")
			}
			s := *(*speechSegment)(seg)
			pcm := append([]float32(nil), unsafe.Slice(s.Samples, s.N)...)
			e.api.destroySegment(seg)
			e.api.vadPop(vad)
			text, err := e.decode(rec, pcm)
			if err != nil {
				return err
			}
			res = append(res, splitLines(text, float64(s.Start)/16000, float64(s.Start+int64(s.N))/16000)...)
		}
		return nil
	}
	for i := 0; i+512 <= len(samples); i += 512 {
		e.api.vadAccept(vad, &samples[i], 512)
		if err := drain(); err != nil {
			return nil, err
		}
	}
	e.api.vadFlush(vad)
	if err := drain(); err != nil {
		return nil, err
	}
	return res, nil
}

// recognizer returns the cached Whisper recogniser for dir and language, creating it on first use.
func (e *Engine) recognizer(dir, language string) (unsafe.Pointer, error) {
	key := dir + "\x00" + language
	if rec, ok := e.recs[key]; ok {
		return rec, nil
	}
	w := filepath.Join(dir, "sherpa-onnx-whisper-base")
	cfg := &recognizerConfig{
		Feat: featureConfig{SampleRate: 16000, FeatureDim: 80},
		Model: modelConfig{
			Whisper: whisperConfig{
				Encoder:      cstr(filepath.Join(w, "base-encoder.int8.onnx")),
				Decoder:      cstr(filepath.Join(w, "base-decoder.int8.onnx")),
				Language:     cstr(language),
				Task:         cstr("transcribe"),
				TailPaddings: -1,
			},
			Tokens:     cstr(filepath.Join(w, "base-tokens.txt")),
			NumThreads: int32(min(8, max(2, runtime.NumCPU()-2))),
			Provider:   cstr("cpu"),
		},
		DecodingMethod: cstr("greedy_search"),
	}
	rec := e.api.createRecognizer(cfg)
	runtime.KeepAlive(cfg)
	if rec == nil {
		return nil, fmt.Errorf("speech: create whisper recognizer failed in %s", w)
	}
	e.recs[key] = rec
	return rec, nil
}

// newVad creates a Silero VAD with the same settings as ai/speech.js.
func (e *Engine) newVad(dir string) (unsafe.Pointer, error) {
	cfg := &vadConfig{
		Silero: sileroVadConfig{
			Model:              cstr(filepath.Join(dir, "silero_vad.onnx")),
			Threshold:          0.45,
			MinSilenceDuration: 0.35,
			MinSpeechDuration:  0.2,
			WindowSize:         512,
			MaxSpeechDuration:  12,
		},
		SampleRate: 16000,
		NumThreads: 1,
		Provider:   cstr("cpu"),
	}
	vad := e.api.createVad(cfg, 60)
	runtime.KeepAlive(cfg)
	if vad == nil {
		return nil, fmt.Errorf("speech: create vad failed for %s", dir)
	}
	return vad, nil
}

// decode runs one segment through a new offline stream and returns the recognised text.
func (e *Engine) decode(rec unsafe.Pointer, pcm []float32) (string, error) {
	st := e.api.createStream(rec)
	if st == nil {
		return "", errors.New("speech: create stream failed")
	}
	defer e.api.destroyStream(st)
	e.api.acceptWaveform(st, 16000, f32ptr(pcm), int32(len(pcm)))
	e.api.decode(rec, st)
	js := e.api.resultJSON(st)
	if js == nil {
		return "", errors.New("speech: no result json")
	}
	defer e.api.destroyResultJSON(js)
	var r struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal([]byte(goString(js)), &r); err != nil {
		return "", err
	}
	return r.Text, nil
}

// splitLines mirrors lines() in ai/speech.js: word-wrap at 32 UTF-16 units, then share
// the time span [t0, t1] by line length, rounded to 2 decimals like JavaScript toFixed.
func splitLines(text string, t0, t1 float64) []Line {
	var out []string
	cur := ""
	for _, w := range strings.FieldsFunc(text, jsSpace) {
		if cur != "" && jsLen(cur+" "+w) > 32 {
			out = append(out, cur)
			cur = w
		} else if cur != "" {
			cur += " " + w
		} else {
			cur = w
		}
	}
	if cur != "" {
		out = append(out, cur)
	}
	total := 0
	for _, l := range out {
		total += jsLen(l)
	}
	if total == 0 {
		total = 1
	}
	res := []Line{}
	t := t0
	for _, l := range out {
		d := (t1 - t0) * float64(jsLen(l)) / float64(total)
		res = append(res, Line{T0: fix2(t), T1: fix2(t + d), Text: l})
		t += d
	}
	return res
}

// jsSpace is the JavaScript \s class, which ai/speech.js splits on.
func jsSpace(r rune) bool {
	return r == 0xFEFF || (r >= 0x2000 && r <= 0x200A) ||
		strings.ContainsRune("\t\n\v\f\r \u00a0\u1680\u2028\u2029\u202f\u205f\u3000", r)
}

// jsLen is JavaScript string length: UTF-16 code units.
func jsLen(s string) int { return len(utf16.Encode([]rune(s))) }

// fix2 is +x.toFixed(2) for x >= 0. The exact binary value is used, and ties go up as in JavaScript.
func fix2(x float64) float64 {
	v := new(big.Float).SetPrec(200).SetFloat64(x)
	v.Mul(v, big.NewFloat(100))
	v.Add(v, big.NewFloat(0.5))
	n, _ := v.Int(nil)
	return float64(n.Int64()) / 100
}

// cstr returns a NUL-terminated copy of s. The config that holds it keeps it reachable.
func cstr(s string) *byte { return &append([]byte(s), 0)[0] }

// goString copies a NUL-terminated C string.
func goString(p unsafe.Pointer) string {
	n := 0
	for *(*byte)(unsafe.Add(p, n)) != 0 {
		n++
	}
	return string(unsafe.Slice((*byte)(p), n))
}

func f32ptr(s []float32) *float32 {
	if len(s) == 0 {
		return nil
	}
	return &s[0]
}

// Structs below mirror sherpa-onnx c-api.h at tag v2.0.4: same fields, same order, same types.
// Zero fields mean defaults. Only the fields used are set.

type featureConfig struct {
	SampleRate int32
	FeatureDim int32
}

type whisperConfig struct {
	Encoder                 *byte
	Decoder                 *byte
	Language                *byte
	Task                    *byte
	TailPaddings            int32
	EnableTokenTimestamps   int32
	EnableSegmentTimestamps int32
}

type transducerConfig struct {
	Encoder *byte
	Decoder *byte
	Joiner  *byte
}

// pathConfig is the layout of every C struct that holds one `const char *` (paraformer,
// nemo_ctc, tdnn, dolphin, zipformer_ctc, wenet_ctc, omnilingual, medasr, fire_red_asr_ctc,
// w2v_bert_ctc and kaldi, whose single field is model_dir).
type pathConfig struct {
	Path *byte
}

type senseVoiceConfig struct {
	Model    *byte
	Language *byte
	UseItn   int32
}

type moonshineConfig struct {
	Preprocessor    *byte
	Encoder         *byte
	UncachedDecoder *byte
	CachedDecoder   *byte
	MergedDecoder   *byte
}

type fireRedAsrConfig struct {
	Encoder *byte
	Decoder *byte
}

type canaryConfig struct {
	Encoder *byte
	Decoder *byte
	SrcLang *byte
	TgtLang *byte
	UsePnc  int32
}

type cohereConfig struct {
	Encoder  *byte
	Decoder  *byte
	Language *byte
	UsePunct int32
	UseItn   int32
}

type funASRNanoConfig struct {
	EncoderAdaptor *byte
	Llm            *byte
	Embedding      *byte
	Tokenizer      *byte
	SystemPrompt   *byte
	UserPrompt     *byte
	MaxNewTokens   int32
	Temperature    float32
	TopP           float32
	Seed           int32
	Language       *byte
	Itn            int32
	Hotwords       *byte
}

type qwen3ASRConfig struct {
	ConvFrontend *byte
	Encoder      *byte
	Decoder      *byte
	Tokenizer    *byte
	MaxTotalLen  int32
	MaxNewTokens int32
	Temperature  float32
	TopP         float32
	Seed         int32
	Hotwords     *byte
}

type modelConfig struct {
	Transducer       transducerConfig
	Paraformer       pathConfig
	NemoCtc          pathConfig
	Whisper          whisperConfig
	Tdnn             pathConfig
	Tokens           *byte
	NumThreads       int32
	Debug            int32
	Provider         *byte
	ModelType        *byte
	ModelingUnit     *byte
	BpeVocab         *byte
	TeleSpeechCtc    *byte
	SenseVoice       senseVoiceConfig
	Moonshine        moonshineConfig
	FireRedAsr       fireRedAsrConfig
	Dolphin          pathConfig
	ZipformerCtc     pathConfig
	Canary           canaryConfig
	WenetCtc         pathConfig
	Omnilingual      pathConfig
	MedAsr           pathConfig
	FunASRNano       funASRNanoConfig
	FireRedAsrCtc    pathConfig
	Qwen3ASR         qwen3ASRConfig
	CohereTranscribe cohereConfig
	W2vBertCtc       pathConfig
	Kaldi            pathConfig
}

type lmConfig struct {
	Model *byte
	Scale float32
}

type homophoneConfig struct {
	DictDir  *byte
	Lexicon  *byte
	RuleFsts *byte
}

type ctcFstDecoderConfig struct {
	Graph     *byte
	MaxActive int32
}

type recognizerConfig struct {
	Feat           featureConfig
	Model          modelConfig
	LM             lmConfig
	DecodingMethod *byte
	MaxActivePaths int32
	HotwordsFile   *byte
	HotwordsScore  float32
	RuleFsts       *byte
	RuleFars       *byte
	BlankPenalty   float32
	HR             homophoneConfig
	CtcFstDecoder  ctcFstDecoderConfig
}

type sileroVadConfig struct {
	Model              *byte
	Threshold          float32
	MinSilenceDuration float32
	MinSpeechDuration  float32
	WindowSize         int32
	MaxSpeechDuration  float32
}

type tenVadConfig struct {
	Model              *byte
	Threshold          float32
	MinSilenceDuration float32
	MinSpeechDuration  float32
	WindowSize         int32
	MaxSpeechDuration  float32
}

type vadConfig struct {
	Silero     sileroVadConfig
	SampleRate int32
	NumThreads int32
	Provider   *byte
	Debug      int32
	Ten        tenVadConfig
}

// speechSegment is SherpaOnnxSpeechSegment. Start is in samples from the start of the stream.
type speechSegment struct {
	Start   int64
	Samples *float32
	N       int32
}
