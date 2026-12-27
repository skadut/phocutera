//go:build windows

package vision

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Compares Go output with the Node reference written by ref.js. Skipped unless PHOTOCUTERA_VISION_REF is set.
// PHOTOCUTERA_MODELS must hold isnet.onnx, lama.onnx and rvm.onnx.
func TestAgainstNodeReference(t *testing.T) {
	ref := os.Getenv("PHOTOCUTERA_VISION_REF")
	if ref == "" {
		t.Skip("PHOTOCUTERA_VISION_REF not set")
	}
	models := os.Getenv("PHOTOCUTERA_MODELS")
	if models == "" {
		t.Fatal("PHOTOCUTERA_MODELS not set")
	}
	dll := filepath.Join("..", "..", "node_modules", "onnxruntime-node", "bin", "napi-v6", "win32", "x64")

	var refInfo struct {
		Matte  struct{ EP string }    `json:"matte"`
		Fill   struct{ EP string }    `json:"fill"`
		VMatte struct{ EPs []string } `json:"vmatte"`
	}
	if b, err := os.ReadFile(filepath.Join(ref, "ref.json")); err != nil {
		t.Fatal(err)
	} else if err := json.Unmarshal(b, &refInfo); err != nil {
		t.Fatal(err)
	}

	read := func(name string) []byte {
		b, err := os.ReadFile(filepath.Join(ref, name))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}

	e, err := Open(dll)
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()

	// check compares every byte with the reference; allowed difference is 2.
	check := func(name string, got, want []byte) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s: length %d, want %d", name, len(got), len(want))
		}
		worst, at := 0, -1
		for i := range got {
			d := int(got[i]) - int(want[i])
			if d < 0 {
				d = -d
			}
			if d > worst {
				worst, at = d, i
			}
		}
		t.Logf("%s: largest difference %d (at byte %d)", name, worst, at)
		if worst > 2 {
			t.Errorf("%s: difference %d > 2 at byte %d (got %d, want %d)", name, worst, at, got[at], want[at])
		}
	}

	// timed runs one job cold (first call, includes model load) and once warm.
	timed := func(name string, fn func() ([]byte, error), want []byte, wantEP string) {
		t.Helper()
		t0 := time.Now()
		got, err := fn()
		cold := time.Since(t0)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%s: provider %s (ref %s), cold %v", name, e.Provider(), wantEP, cold.Round(time.Millisecond))
		check(name, got, want)
		t0 = time.Now()
		if got, err = fn(); err != nil {
			t.Fatal(err)
		}
		t.Logf("%s: warm %v", name, time.Since(t0).Round(time.Millisecond))
		check(name+" (warm)", got, want)
	}

	timed("matte", func() ([]byte, error) {
		return e.Matte(models, read("matte_in.rgba"))
	}, read("matte_out.alpha"), refInfo.Matte.EP)

	fillIn, fillMask := read("fill_in.rgba"), read("fill_mask.bin")
	timed("fill", func() ([]byte, error) {
		return e.Fill(models, fillIn, fillMask)
	}, read("fill_out.rgba"), refInfo.Fill.EP)

	// Video: one sequence, frame 0 resets the state. Cold timing covers the first sequence.
	vIn := make([][]byte, 4)
	vWant := make([][]byte, 4)
	for f := range vIn {
		vIn[f] = read(fmt.Sprintf("vmatte_in_%d.rgba", f))
		vWant[f] = read(fmt.Sprintf("vmatte_out_%d.alpha", f))
	}
	t0 := time.Now()
	for f := range vIn {
		got, err := e.VMatte(models, vIn[f], 640, 360, f == 0)
		if err != nil {
			t.Fatal(err)
		}
		check(fmt.Sprintf("vmatte frame %d", f), got, vWant[f])
		if p := e.Provider(); p != refInfo.VMatte.EPs[f] {
			t.Logf("vmatte frame %d: provider %s, ref %s", f, p, refInfo.VMatte.EPs[f])
		}
	}
	t.Logf("vmatte: 4 frames in %v, provider %s", time.Since(t0).Round(time.Millisecond), e.Provider())
}

// Input length errors must not reach the model.
func TestBadLengths(t *testing.T) {
	e := &Engine{}
	if _, err := e.Matte("x", make([]byte, 10)); err == nil {
		t.Error("matte: no error for short input")
	}
	if _, err := e.Fill("x", make([]byte, 512*512*4), make([]byte, 10)); err == nil {
		t.Error("fill: no error for short mask")
	}
	if _, err := e.VMatte("x", make([]byte, 10), 640, 360, true); err == nil {
		t.Error("vmatte: no error for short frame")
	}
}

// Self-check for the JS-compatible byte conversions.
func TestConversions(t *testing.T) {
	cases := []struct {
		v    float64
		want byte
	}{{-3, 0}, {0.5, 0}, {1.4, 1}, {254.5, 254}, {254.6, 255}, {300, 255}, {2.5, 2}, {3.5, 4}}
	for _, c := range cases {
		if got := clamp8(c.v); got != c.want {
			t.Errorf("clamp8(%v) = %d, want %d", c.v, got, c.want)
		}
	}
	if toU8(255.4) != 255 || toU8(-0.4) != 0 || toU8(256) != 0 || toU8(257) != 1 {
		t.Error("toU8 wrap or round wrong")
	}
}
