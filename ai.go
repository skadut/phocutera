package main

import (
	"bytes"
	"encoding/gob"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"unsafe"

	"photocutera/ai/speech"
	"photocutera/ai/vision"
)

// Each AI engine runs in a second copy of this program: one that runs out of memory does not take the editor with it,
// and the two engines need different versions of onnxruntime.dll, which cannot share a process.
type request struct {
	Job, Models, Language string
	Data                  []byte // pixels, pixels followed by a mask, or 32-bit float samples
	W, H                  int
	X, Y                  float64
	Reset                 bool
}
type answer struct {
	Data  []byte
	Lines []speech.Line
	Err   string
}

type helper struct {
	kind, dlls string
	mu         sync.Mutex // one job at a time
	cmd        *exec.Cmd
	enc        *gob.Encoder
	dec        *gob.Decoder
	proc       sync.Mutex   // guards cmd against stop() during a job
	said       bytes.Buffer // what the process printed, which holds the reason of a crash
	log        func(string)
}

func (h *helper) ask(q request) (answer, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.cmd == nil {
		if err := h.start(); err != nil {
			return answer{}, err
		}
	}
	var a answer
	if h.enc.Encode(q) != nil || h.dec.Decode(&a) != nil {
		if how := h.stop(); how != "" {
			said := h.said.Bytes()
			h.log(fmt.Sprintf("%s helper stopped during %s, %d x %d, %d bytes: %s\n%s", h.kind, q.Job, q.W, q.H, len(q.Data), how, said[max(0, len(said)-12000):]))
		}
		return a, errors.New("The AI engine stopped. This PC may be low on memory")
	}
	if a.Err != "" {
		return a, errors.New(a.Err)
	}
	return a, nil
}

func (h *helper) start() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	c := exec.Command(exe, "--ai", h.kind, h.dlls)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	in, err := c.StdinPipe()
	if err != nil {
		return err
	}
	out, err := c.StdoutPipe()
	if err != nil {
		return err
	}
	h.said.Reset()
	c.Stderr = &h.said
	if err := c.Start(); err != nil {
		return err
	}
	h.proc.Lock()
	h.cmd, h.enc, h.dec = c, gob.NewEncoder(in), gob.NewDecoder(out)
	h.proc.Unlock()
	return nil
}

// stop returns how the process ended, or nothing when it was not running.
func (h *helper) stop() (how string) {
	h.proc.Lock()
	defer h.proc.Unlock()
	if h.cmd != nil {
		h.cmd.Process.Kill()
		h.cmd.Wait()
		how = h.cmd.ProcessState.String()
		h.cmd = nil
	}
	return how
}

// aiMain is the second copy: jobs in on stdin, answers out on stdout, until the editor closes the pipe.
func aiMain(kind, dlls string) {
	var run func(request) (answer, error)
	var once error
	switch kind {
	case "vision":
		e, err := vision.Open(dlls)
		once = err
		run = func(q request) (a answer, err error) {
			switch q.Job {
			case "matte":
				a.Data, err = e.Matte(q.Models, q.Data)
			case "fill":
				const n = 512 * 512
				if len(q.Data) != n*5 {
					return a, errors.New("Bad request")
				}
				a.Data, err = e.Fill(q.Models, q.Data[:n*4], q.Data[n*4:])
			case "vmatte":
				a.Data, err = e.VMatte(q.Models, q.Data, q.W, q.H, q.Reset)
			case "pick":
				a.Data, err = e.Pick(q.Models, q.Data, q.W, q.H, q.X, q.Y)
			default:
				err = errors.New("Bad request")
			}
			return a, err
		}
	case "speech":
		e, err := speech.Open(dlls)
		once = err
		run = func(q request) (a answer, err error) {
			if q.Job != "transcribe" || len(q.Data) < 4 {
				return a, errors.New("Bad request")
			}
			a.Lines, err = e.Transcribe(q.Models, unsafe.Slice((*float32)(unsafe.Pointer(&q.Data[0])), len(q.Data)/4), q.Language)
			return a, err
		}
	default:
		os.Exit(2)
	}
	enc, dec := gob.NewEncoder(os.Stdout), gob.NewDecoder(os.Stdin)
	for {
		var q request
		if err := dec.Decode(&q); err != nil {
			if err != io.EOF {
				os.Exit(1)
			}
			return
		}
		a, err := answer{}, once
		if err == nil {
			a, err = run(q)
		}
		if err != nil {
			a = answer{Err: err.Error()}
		}
		if enc.Encode(a) != nil {
			return
		}
	}
}
