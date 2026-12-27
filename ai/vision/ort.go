//go:build windows

// Thin calls into onnxruntime.dll through the OrtApi function table (no cgo).
// Table indexes were counted from onnxruntime_c_api.h at tag v1.31.1 (struct OrtApi, 428 members).
package vision

import (
	"errors"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	ortAPIVersion = 31 // ORT_API_VERSION in v1.31.1

	ixGetErrorMessage                  = 2
	ixCreateEnv                        = 3
	ixCreateSession                    = 7
	ixRun                              = 9
	ixCreateSessionOptions             = 10
	ixSetSessionExecutionMode          = 13
	ixDisableMemPattern                = 17
	ixDisableCpuMemArena               = 19
	ixSetSessionLogSeverityLevel       = 22
	ixSetSessionGraphOptimizationLevel = 23
	ixSessionGetInputCount             = 30
	ixSessionGetOutputCount            = 31
	ixSessionGetInputName              = 36
	ixSessionGetOutputName             = 37
	ixCreateCpuMemoryInfo              = 69
	ixGetAllocatorWithDefaultOptions   = 78
	ixAllocatorFree                    = 76
	ixCreateTensorWithDataAsOrtValue   = 49
	ixGetTensorMutableData             = 51
	ixGetTensorShapeElementCount       = 64
	ixGetTensorTypeAndShape            = 65
	ixReleaseEnv                       = 92
	ixReleaseStatus                    = 93
	ixReleaseMemoryInfo                = 94
	ixReleaseSession                   = 95
	ixReleaseValue                     = 96
	ixReleaseTensorTypeAndShapeInfo    = 99
	ixReleaseSessionOptions            = 100
)

const (
	ortLogError       = 3  // ORT_LOGGING_LEVEL_ERROR
	ortEnableAll      = 99 // ORT_ENABLE_ALL
	ortSequential     = 0  // ORT_SEQUENTIAL
	ortDeviceAllocTyp = 0  // OrtDeviceAllocator
	ortMemTypeDefault = 0  // OrtMemTypeDefault
	onnxFloat         = 1  // ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT
)

type ortLib struct {
	api   uintptr // OrtApi*
	env   uintptr // OrtEnv*
	mem   uintptr // OrtMemoryInfo* (CPU) for tensors built from Go memory
	alloc uintptr // default OrtAllocator*, owned by ORT
	dmlFn uintptr // OrtSessionOptionsAppendExecutionProvider_DML, 0 if not exported
}

func loadORT(dllDir string) (*ortLib, error) {
	h, err := windows.LoadLibraryEx(filepath.Join(dllDir, "onnxruntime.dll"), 0, windows.LOAD_WITH_ALTERED_SEARCH_PATH)
	if err != nil {
		return nil, err
	}
	getBase, err := windows.GetProcAddress(h, "OrtGetApiBase")
	if err != nil {
		return nil, err
	}
	base, _, _ := syscall.SyscallN(getBase)
	if base == 0 {
		return nil, errors.New("OrtGetApiBase returned null")
	}
	// OrtApiBase: GetApi at offset 0, GetVersionString at offset 8.
	getApi := *(*uintptr)(unsafe.Pointer(base))
	getVer := *(*uintptr)(unsafe.Pointer(base + 8))
	if v := gostr(callAddr(getVer)); !strings.HasPrefix(v, "1.31.") {
		return nil, errors.New("onnxruntime.dll version " + v + ", want 1.31.x")
	}
	api := callAddr(getApi, ortAPIVersion)
	if api == 0 {
		return nil, errors.New("GetApi(31) returned null")
	}
	o := &ortLib{api: api}
	o.dmlFn, _ = windows.GetProcAddress(h, "OrtSessionOptionsAppendExecutionProvider_DML")

	var alloc, mem, env uintptr
	logid := []byte("vision\x00")
	if err := o.check(o.call(ixCreateEnv, ortLogError, uintptr(unsafe.Pointer(&logid[0])), uintptr(unsafe.Pointer(&env)))); err != nil {
		return nil, err
	}
	o.env = env
	if err := o.check(o.call(ixGetAllocatorWithDefaultOptions, uintptr(unsafe.Pointer(&alloc)))); err != nil {
		o.close()
		return nil, err
	}
	o.alloc = alloc
	if err := o.check(o.call(ixCreateCpuMemoryInfo, ortDeviceAllocTyp, ortMemTypeDefault, uintptr(unsafe.Pointer(&mem)))); err != nil {
		o.close()
		return nil, err
	}
	o.mem = mem
	return o, nil
}

// close releases what loadORT made. The DLL stays loaded.
func (o *ortLib) close() {
	if o.mem != 0 {
		o.call(ixReleaseMemoryInfo, o.mem)
		o.mem = 0
	}
	if o.env != 0 {
		o.call(ixReleaseEnv, o.env)
		o.env = 0
	}
}

// fn returns the function pointer at table index ix.
func (o *ortLib) fn(ix int) uintptr {
	return *(*uintptr)(unsafe.Pointer(o.api + uintptr(ix)*8))
}

// The Go memory whose address is in args stays put until the call returns, as long as the conversion to uintptr stands in the call itself.
//
//go:uintptrescapes
func (o *ortLib) call(ix int, args ...uintptr) uintptr {
	return callAddr(o.fn(ix), args...)
}

//go:uintptrescapes
func callAddr(fn uintptr, args ...uintptr) uintptr {
	r, _, _ := syscall.SyscallN(fn, args...)
	return r
}

// check turns a non-null OrtStatus into an error and releases it.
func (o *ortLib) check(st uintptr) error {
	if st == 0 {
		return nil
	}
	msg := gostr(o.call(ixGetErrorMessage, st))
	o.call(ixReleaseStatus, st)
	return errors.New("onnxruntime: " + msg)
}

func gostr(p uintptr) string {
	if p == 0 {
		return ""
	}
	var b []byte
	for ; ; p++ {
		c := *(*byte)(unsafe.Pointer(p))
		if c == 0 {
			return string(b)
		}
		b = append(b, c)
	}
}

// newSession creates one session. With dml it adds DirectML with memory pattern off and sequential execution,
// the settings vision.js uses for the GPU.
func (o *ortLib) newSession(file string, dml bool) (uintptr, error) {
	var opts, s uintptr
	if err := o.check(o.call(ixCreateSessionOptions, uintptr(unsafe.Pointer(&opts)))); err != nil {
		return 0, err
	}
	defer o.call(ixReleaseSessionOptions, opts)

	var err error
	chk := func(st uintptr) {
		if e := o.check(st); err == nil {
			err = e
		}
	}
	chk(o.call(ixDisableCpuMemArena, opts))
	chk(o.call(ixSetSessionLogSeverityLevel, opts, ortLogError))
	chk(o.call(ixSetSessionGraphOptimizationLevel, opts, ortEnableAll))
	if dml {
		if o.dmlFn == 0 {
			chk(0)
			err = errors.New("DirectML export not found")
		} else {
			chk(callAddr(o.dmlFn, opts, 0))
			chk(o.call(ixDisableMemPattern, opts))
			chk(o.call(ixSetSessionExecutionMode, opts, ortSequential))
		}
	}
	if err != nil {
		return 0, err
	}

	path, err := windows.UTF16PtrFromString(file)
	if err != nil {
		return 0, err
	}
	st := o.call(ixCreateSession, o.env, uintptr(unsafe.Pointer(path)), opts, uintptr(unsafe.Pointer(&s)))
	runtime.KeepAlive(path)
	if err := o.check(st); err != nil {
		return 0, err
	}
	return s, nil
}

// ioNames reads input and output names of session s.
func (o *ortLib) ioNames(s uintptr) (in, out []string, err error) {
	read := func(countIx, nameIx int) ([]string, error) {
		var n uintptr
		if err := o.check(o.call(countIx, s, uintptr(unsafe.Pointer(&n)))); err != nil {
			return nil, err
		}
		names := make([]string, n)
		for i := range names {
			var p uintptr
			if err := o.check(o.call(nameIx, s, uintptr(i), o.alloc, uintptr(unsafe.Pointer(&p)))); err != nil {
				return nil, err
			}
			names[i] = gostr(p)
			o.call(ixAllocatorFree, o.alloc, p)
		}
		return names, nil
	}
	if in, err = read(ixSessionGetInputCount, ixSessionGetInputName); err != nil {
		return nil, nil, err
	}
	out, err = read(ixSessionGetOutputCount, ixSessionGetOutputName)
	return in, out, err
}

// tensor is one OrtValue. For inputs, data is Go memory that ORT reads in place; it is pinned until release.
type tensor struct {
	h     uintptr
	data  []float32
	shape []int64
	pin   runtime.Pinner
}

func (o *ortLib) newTensor(data []float32, shape []int64) (*tensor, error) {
	t := &tensor{data: data, shape: append([]int64(nil), shape...)}
	t.pin.Pin(&t.data[0])
	err := o.check(o.call(ixCreateTensorWithDataAsOrtValue, o.mem,
		uintptr(unsafe.Pointer(&t.data[0])), uintptr(len(t.data)*4),
		uintptr(unsafe.Pointer(&t.shape[0])), uintptr(len(t.shape)), onnxFloat,
		uintptr(unsafe.Pointer(&t.h))))
	if err != nil {
		t.pin.Unpin()
		return nil, err
	}
	return t, nil
}

// floats copies an output tensor's float32 data into Go memory.
func (o *ortLib) floats(t *tensor) ([]float32, error) {
	var info, n, p uintptr
	if err := o.check(o.call(ixGetTensorTypeAndShape, t.h, uintptr(unsafe.Pointer(&info)))); err != nil {
		return nil, err
	}
	err := o.check(o.call(ixGetTensorShapeElementCount, info, uintptr(unsafe.Pointer(&n))))
	o.call(ixReleaseTensorTypeAndShapeInfo, info)
	if err != nil {
		return nil, err
	}
	if err := o.check(o.call(ixGetTensorMutableData, t.h, uintptr(unsafe.Pointer(&p)))); err != nil {
		return nil, err
	}
	return append([]float32(nil), unsafe.Slice((*float32)(unsafe.Pointer(p)), n)...), nil
}

// release frees an OrtValue and unpins its Go memory.
func (o *ortLib) release(t *tensor) {
	if t == nil {
		return
	}
	if t.h != 0 {
		o.call(ixReleaseValue, t.h)
		t.h = 0
	}
	t.pin.Unpin()
}

// run calls OrtRun. Outputs come back as new tensors the caller releases.
func (o *ortLib) run(s uintptr, names []string, in []*tensor, want []string) ([]*tensor, error) {
	var pin runtime.Pinner // the name lists hold plain addresses, which the garbage collector does not see
	defer pin.Unpin()
	cstr := func(v string) uintptr {
		b := append([]byte(v), 0)
		pin.Pin(&b[0])
		return uintptr(unsafe.Pointer(&b[0]))
	}
	inN := make([]uintptr, len(names))
	for i, v := range names {
		inN[i] = cstr(v)
	}
	inV := make([]uintptr, len(in))
	for i, t := range in {
		inV[i] = t.h
	}
	outN := make([]uintptr, len(want))
	for i, v := range want {
		outN[i] = cstr(v)
	}
	outV := make([]uintptr, len(want))
	st := o.call(ixRun, s, 0, uintptr(unsafe.Pointer(&inN[0])), uintptr(unsafe.Pointer(&inV[0])), uintptr(len(in)),
		uintptr(unsafe.Pointer(&outN[0])), uintptr(len(want)), uintptr(unsafe.Pointer(&outV[0])))
	runtime.KeepAlive(in)
	if err := o.check(st); err != nil {
		for _, h := range outV {
			if h != 0 {
				o.call(ixReleaseValue, h)
			}
		}
		return nil, err
	}
	res := make([]*tensor, len(outV))
	for i, h := range outV {
		res[i] = &tensor{h: h}
	}
	return res, nil
}
