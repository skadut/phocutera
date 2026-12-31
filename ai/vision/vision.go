//go:build windows

// Go port of ai/vision.js: background matting (ISNet), object fill (LaMa) and video matting (RobustVideoMatting).
// Same tensors, pre- and post-processing, and fallback as the JS version. One model is loaded at a time.
package vision

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"strings"
	"sync"
)

type Engine struct {
	mu   sync.Mutex
	o    *ortLib
	s    uintptr // OrtSession* of the loaded model, 0 if none
	file string  // model path of s
	in   []string
	out  []string
	ep   string    // "dml" or "cpu", the one last used
	mem  []*tensor // video model state from the previous frame (r1..r4)
	pk   string    // pickKey of the photo emb was made from
	emb  []float32 // Pick: image embedding of pk, kept across model switches
}

// Open loads onnxruntime.dll from dllDir (DirectML.dll must sit beside it).
func Open(dllDir string) (*Engine, error) {
	o, err := loadORT(dllDir)
	if err != nil {
		return nil, err
	}
	return &Engine{o: o}, nil
}

// Close releases the loaded model, the video state and the runtime environment.
func (e *Engine) Close() {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, t := range e.mem {
		e.o.release(t)
	}
	e.mem = nil
	e.unload()
	e.o.close()
}

// Provider returns "dml" or "cpu", the provider used by the last job.
func (e *Engine) Provider() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.ep
}

// Matte: 1024x1024 RGBA in, 1024x1024 alpha out.
func (e *Engine) Matte(modelDir string, rgba []byte) (alpha []byte, err error) {
	const w, h = 1024, 1024
	n := w * h
	if len(rgba) != n*4 {
		return nil, errors.New("matte: want 1024x1024 RGBA")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	file := filepath.Join(modelDir, "isnet.onnx")
	if err := e.session(file); err != nil {
		return nil, err
	}
	x := make([]float32, n*3)
	for i := 0; i < n; i++ {
		for c := 0; c < 3; c++ {
			x[c*n+i] = float32(float64(rgba[i*4+c])/255 - 0.5)
		}
	}
	in, err := e.o.newTensor(x, []int64{1, 3, h, w})
	if err != nil {
		return nil, err
	}
	defer e.o.release(in)
	outs, err := e.run([]string{e.in[0]}, []*tensor{in}, e.out[:1])
	if err != nil {
		return nil, err
	}
	defer e.o.release(outs[0])
	y, err := e.o.floats(outs[0])
	if err != nil {
		return nil, err
	}
	if len(y) != n {
		return nil, errors.New("matte: model output size")
	}
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, v := range y {
		lo = math.Min(lo, float64(v))
		hi = math.Max(hi, float64(v))
	}
	den := hi - lo
	if den == 0 {
		den = 1
	}
	alpha = make([]byte, n)
	for i, v := range y {
		alpha[i] = toU8(255 * (float64(v) - lo) / den)
	}
	return alpha, nil
}

// Fill: 512x512 RGBA plus 512x512 mask (255 = fill) in, 512x512 RGBA out.
func (e *Engine) Fill(modelDir string, rgba, mask []byte) (out []byte, err error) {
	const w, h = 512, 512
	n := w * h
	if len(rgba) != n*4 {
		return nil, errors.New("fill: want 512x512 RGBA")
	}
	if len(mask) != n {
		return nil, errors.New("fill: want 512x512 mask")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	file := filepath.Join(modelDir, "lama.onnx")
	if err := e.session(file); err != nil {
		return nil, err
	}
	if len(e.in) < 2 {
		return nil, errors.New("fill: model needs two inputs")
	}
	// Same input pick as vision.js: the input whose name contains "mask" is the mask.
	im, mk := e.in[0], e.in[1]
	if strings.Contains(strings.ToLower(e.in[0]), "mask") {
		im, mk = e.in[1], e.in[0]
	}
	x := make([]float32, n*3)
	k := make([]float32, n)
	for i := 0; i < n; i++ {
		if mask[i] > 127 {
			k[i] = 1
		}
		for c := 0; c < 3; c++ {
			x[c*n+i] = float32(float64(rgba[i*4+c]) / 255)
		}
	}
	xt, err := e.o.newTensor(x, []int64{1, 3, h, w})
	if err != nil {
		return nil, err
	}
	defer e.o.release(xt)
	kt, err := e.o.newTensor(k, []int64{1, 1, h, w})
	if err != nil {
		return nil, err
	}
	defer e.o.release(kt)
	outs, err := e.run([]string{im, mk}, []*tensor{xt, kt}, e.out[:1])
	if err != nil {
		return nil, err
	}
	defer e.o.release(outs[0])
	y, err := e.o.floats(outs[0])
	if err != nil {
		return nil, err
	}
	if len(y) != 3*n {
		return nil, errors.New("fill: model output size")
	}
	// Model may output 0..1 or 0..255: sample 3000 values, as vision.js does.
	var mx float64
	for i := 0; i < 3000; i++ {
		mx = math.Max(mx, float64(y[i*7%len(y)]))
	}
	g := 1.0
	if mx <= 2 {
		g = 255
	}
	out = make([]byte, n*4)
	for i := 0; i < n; i++ {
		for c := 0; c < 3; c++ {
			out[i*4+c] = clamp8(float64(y[c*n+i]) * g)
		}
		out[i*4+3] = 255
	}
	return out, nil
}

// VMatte: one video frame (w x h RGBA) in, w x h alpha out. Send frames in order; reset on the first.
func (e *Engine) VMatte(modelDir string, rgba []byte, w, h int, reset bool) (alpha []byte, err error) {
	if w <= 0 || h <= 0 || len(rgba) != w*h*4 {
		return nil, errors.New("vmatte: frame size does not match")
	}
	n := w * h
	e.mu.Lock()
	defer e.mu.Unlock()
	file := filepath.Join(modelDir, "rvm.onnx")
	if err := e.session(file); err != nil {
		return nil, err
	}
	x := make([]float32, n*3)
	for i := 0; i < n; i++ {
		for c := 0; c < 3; c++ {
			x[c*n+i] = float32(float64(rgba[i*4+c]) / 255)
		}
	}
	if reset || e.mem == nil {
		for _, t := range e.mem {
			e.o.release(t)
		}
		e.mem = nil
		for range 4 {
			t, err := e.o.newTensor([]float32{0}, []int64{1, 1, 1, 1})
			if err != nil {
				return nil, err
			}
			e.mem = append(e.mem, t)
		}
	}
	src, err := e.o.newTensor(x, []int64{1, 3, int64(h), int64(w)})
	if err != nil {
		return nil, err
	}
	defer e.o.release(src)
	ratio, err := e.o.newTensor([]float32{float32(math.Min(1, 512/float64(max(w, h))))}, []int64{1})
	if err != nil {
		return nil, err
	}
	defer e.o.release(ratio)
	names := []string{"src", "downsample_ratio", "r1i", "r2i", "r3i", "r4i"}
	ins := append([]*tensor{src, ratio}, e.mem...)
	outs, err := e.run(names, ins, []string{"pha", "r1o", "r2o", "r3o", "r4o"})
	if err != nil {
		return nil, err
	}
	y, err := e.o.floats(outs[0])
	if err == nil && len(y) != n {
		err = errors.New("vmatte: model output size")
	}
	if err != nil {
		for _, t := range outs {
			e.o.release(t)
		}
		return nil, err
	}
	// The state outputs become the next frame's inputs.
	for _, t := range e.mem {
		e.o.release(t)
	}
	e.mem = outs[1:]
	e.o.release(outs[0])
	alpha = make([]byte, n)
	for i, v := range y {
		alpha[i] = toU8(255 * float64(v))
	}
	return alpha, nil
}

// Pick: photo (w x h RGBA, long side 1024, the size the model works at) and a clicked point in, w x h alpha of the object there out.
// The embedding is kept while the photo stays the same, so more clicks on it only run the decoder.
func (e *Engine) Pick(modelDir string, rgba []byte, w, h int, x, y float64) (alpha []byte, err error) {
	if w < 1 || h < 1 || max(w, h) != 1024 || len(rgba) != w*h*4 {
		return nil, errors.New("pick: want an RGBA photo with a long side of 1024")
	}
	if !(x >= 0 && x < float64(w) && y >= 0 && y < float64(h)) {
		return nil, errors.New("pick: point outside the photo")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if k := pickKey(w, h, rgba); k != e.pk {
		e.pk, e.emb = "", nil
		emb, err := e.encode(modelDir, rgba, w, h)
		if err != nil {
			return nil, err
		}
		e.pk, e.emb = k, emb
	}
	return e.decode(modelDir, w, h, x, y)
}

// pickKey identifies a photo for the embedding cache by its size and pixels.
func pickKey(w, h int, rgba []byte) string {
	s := sha256.New()
	fmt.Fprintf(s, "%dx%d\n", w, h)
	s.Write(rgba)
	return string(s.Sum(nil))
}

// encode runs the SAM image encoder: the photo in, the 256x64x64 embedding out.
func (e *Engine) encode(modelDir string, rgba []byte, w, h int) ([]float32, error) {
	if err := e.onCPU(filepath.Join(modelDir, "sam_encoder.onnx")); err != nil {
		return nil, err
	}
	x := make([]float32, w*h*3)
	for i := 0; i < w*h; i++ {
		for c := 0; c < 3; c++ {
			x[i*3+c] = float32(rgba[i*4+c])
		}
	}
	in, err := e.o.newTensor(x, []int64{int64(h), int64(w), 3})
	if err != nil {
		return nil, err
	}
	defer e.o.release(in)
	outs, err := e.run([]string{"input_image"}, []*tensor{in}, []string{"image_embeddings"})
	if err != nil {
		return nil, err
	}
	defer e.o.release(outs[0])
	y, err := e.o.floats(outs[0])
	if err != nil {
		return nil, err
	}
	if len(y) != 256*64*64 {
		return nil, errors.New("pick: model output size")
	}
	return y, nil
}

// decode runs the SAM mask decoder on the kept embedding and returns the chosen mask as alpha.
func (e *Engine) decode(modelDir string, w, h int, x, y float64) (alpha []byte, err error) {
	n := w * h
	if err := e.onCPU(filepath.Join(modelDir, "sam_decoder.onnx")); err != nil {
		return nil, err
	}
	feed := []struct {
		v []float32
		s []int64
	}{
		{e.emb, []int64{1, 256, 64, 64}},
		{[]float32{float32(x), float32(y), 0, 0}, []int64{1, 2, 2}},
		{[]float32{1, -1}, []int64{1, 2}},
		{make([]float32, 256*256), []int64{1, 1, 256, 256}},
		{[]float32{0}, []int64{1}},
		{[]float32{float32(h), float32(w)}, []int64{2}},
	}
	var in []*tensor
	defer func() {
		for _, t := range in {
			e.o.release(t)
		}
	}()
	for _, f := range feed {
		t, err := e.o.newTensor(f.v, f.s)
		if err != nil {
			return nil, err
		}
		in = append(in, t)
	}
	outs, err := e.run([]string{"image_embeddings", "point_coords", "point_labels", "mask_input", "has_mask_input", "orig_im_size"}, in, []string{"masks", "iou_predictions"})
	if err != nil {
		return nil, err
	}
	defer func() {
		for _, t := range outs {
			e.o.release(t)
		}
	}()
	masks, err := e.o.floats(outs[0])
	if err != nil {
		return nil, err
	}
	iou, err := e.o.floats(outs[1])
	if err != nil {
		return nil, err
	}
	if len(masks) != 4*n || len(iou) != 4 {
		return nil, errors.New("pick: model output size")
	}
	// Mask 3 is the whole object when it is stable enough, otherwise the best of 1 to 3 by predicted IoU.
	var hi, lo int
	for _, v := range masks[3*n:] {
		if v > 1 {
			hi++
		}
		if v > -1 {
			lo++
		}
	}
	best := 3
	if lo == 0 || float64(hi) < 0.85*float64(lo) {
		best = 1
		for k := 2; k <= 3; k++ {
			if iou[k] > iou[best] {
				best = k
			}
		}
	}
	alpha = make([]byte, n)
	for i, v := range masks[best*n : (best+1)*n] {
		alpha[i] = toU8(255 / (1 + math.Exp(-float64(v))))
	}
	return alpha, nil
}

// session makes file the loaded model: DirectML first, then CPU. Any other loaded model is released first.
func (e *Engine) session(file string) error {
	if e.s != 0 && e.file == file {
		return nil
	}
	e.unload()
	if err := e.load(file, true); err == nil {
		return nil
	}
	return e.load(file, false)
}

// onCPU is session without DirectML. Preparing a small model for the graphics card takes longer than running it here.
func (e *Engine) onCPU(file string) error {
	if e.s != 0 && e.file == file {
		return nil
	}
	e.unload()
	return e.load(file, false)
}

func (e *Engine) load(file string, dml bool) error {
	s, err := e.o.newSession(file, dml)
	if err != nil {
		return err
	}
	in, out, err := e.o.ioNames(s)
	if err != nil {
		e.o.call(ixReleaseSession, s)
		return err
	}
	e.s, e.file, e.in, e.out = s, file, in, out
	e.ep = "cpu"
	if dml {
		e.ep = "dml"
	}
	return nil
}

func (e *Engine) unload() {
	if e.s != 0 {
		e.o.call(ixReleaseSession, e.s)
		e.s, e.file, e.in, e.out = 0, "", nil, nil
	}
}

// run feeds the loaded model. If the GPU rejects an operator at run time, it moves to the CPU once, as vision.js does.
func (e *Engine) run(names []string, in []*tensor, want []string) ([]*tensor, error) {
	out, err := e.o.run(e.s, names, in, want)
	if err == nil || e.ep == "cpu" {
		return out, err
	}
	file := e.file
	e.unload()
	if err := e.load(file, false); err != nil {
		return nil, err
	}
	return e.o.run(e.s, names, in, want)
}

// toU8 mirrors a JS Uint8Array store of Math.round(v): round half up, then wrap modulo 256, NaN and Inf to 0.
func toU8(v float64) byte {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return byte(int64(math.Floor(v + 0.5)))
}

// clamp8 mirrors a JS Uint8ClampedArray store: clamp to 0..255, round half to even, NaN to 0.
func clamp8(v float64) byte {
	if !(v > 0) {
		return 0
	}
	if v >= 255 {
		return 255
	}
	f := math.Floor(v)
	switch d := v - f; {
	case d < 0.5:
		return byte(f)
	case d > 0.5:
		return byte(f + 1)
	case int(f)%2 == 0:
		return byte(f)
	default:
		return byte(f + 1)
	}
}
