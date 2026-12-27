package speech

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestSplitLines(t *testing.T) {
	got := splitLines("aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd", 0, 4)
	want := []Line{
		{T0: 0, T1: 3.05, Text: "aaaaaaaaaa bbbbbbbbbb cccccccccc"},
		{T0: 3.05, T1: 4, Text: "dddddddddd"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("splitLines = %+v, want %+v", got, want)
	}
	if got := splitLines(" \n ", 0, 1); got == nil || len(got) != 0 {
		t.Fatalf("blank text: got %#v, want empty non-nil slice", got)
	}
	if n := jsLen("a\U0001F600"); n != 3 {
		t.Fatalf("jsLen(a emoji) = %d, want 3 UTF-16 units", n)
	}
}

// refClip is one file written by ref-speech/run.js (Node, ai/speech.js).
type refClip struct {
	Clip     string  `json:"clip"`
	Language string  `json:"language"`
	Samples  string  `json:"samples"`
	Lines    []Line  `json:"lines"`
	Ms       float64 `json:"ms"`
}

// TestMatchesNode runs the Go engine on the samples Node used and compares the lines.
// Skipped unless PHOTOCUTERA_SPEECH_REF (reference folder) is set; PHOTOCUTERA_MODELS holds the models.
func TestMatchesNode(t *testing.T) {
	ref := os.Getenv("PHOTOCUTERA_SPEECH_REF")
	if ref == "" {
		t.Skip("PHOTOCUTERA_SPEECH_REF not set")
	}
	models := os.Getenv("PHOTOCUTERA_MODELS")
	if models == "" {
		t.Fatal("PHOTOCUTERA_MODELS not set")
	}
	e, err := Open(filepath.Join("..", "..", "node_modules", "sherpa-onnx-win-x64"))
	if err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(ref, "*.json"))
	if len(files) == 0 {
		t.Fatalf("no reference json in %s", ref)
	}
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		var want refClip
		if err := json.Unmarshal(raw, &want); err != nil {
			t.Fatal(err)
		}
		t.Run(want.Clip+" lang="+want.Language, func(t *testing.T) {
			samples := readF32(t, filepath.Join(ref, want.Samples))
			start := time.Now()
			got, err := e.Transcribe(models, samples, want.Language)
			took := time.Since(start)
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("%d samples: node %.0f ms, go %d ms", len(samples), want.Ms, took.Milliseconds())
			if len(got) != len(want.Lines) {
				t.Fatalf("lines: go %d, node %d\ngo   %+v\nnode %+v", len(got), len(want.Lines), got, want.Lines)
			}
			for i := range got {
				g, w := got[i], want.Lines[i]
				if g.Text != w.Text || math.Abs(g.T0-w.T0) > 0.02 || math.Abs(g.T1-w.T1) > 0.02 {
					t.Errorf("line %d: go %+v, node %+v", i, g, w)
				}
			}
		})
	}
}

// readF32 reads little-endian float32 samples written by ref-speech/run.js.
func readF32(t *testing.T, path string) []float32 {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	s := make([]float32, len(b)/4)
	for i := range s {
		s[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return s
}
