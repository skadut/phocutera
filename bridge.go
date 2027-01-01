package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"photocutera/store"
)

//go:embed packs.json
var packList []byte

var packEvent = mygo.NewEvent[float64]("pack")

// bridge answers the requests of ui/native.js. Small values travel in the query, files and pixels as the body.
type bridge struct {
	win    *mygo.Window
	store  store.Store
	packs  store.Packs
	ai     map[string]*helper
	mu     sync.Mutex
	export []string // where the files of the running export go, chosen by the user
	open   string   // the project file the user chose to open
	up     map[string]*upload
}

// upload is a file on its way from the page. It comes in parts, because WebView2 crashes on a body of several hundred megabytes.
type upload struct {
	w    *io.PipeWriter
	done chan error
}

const part = 32 << 20 // the same as PART in ui/native.js

func newBridge() (*bridge, error) {
	dir := os.Getenv("PHOTOCUTERA_DATA")
	if dir == "" {
		d, err := mygo.App.Path(mygo.PathUserData)
		if err != nil {
			return nil, err
		}
		dir = d
	}
	models := os.Getenv("PHOTOCUTERA_MODELS")
	if models == "" {
		models = filepath.Join(dir, "models")
	}
	res, err := mygo.App.Path(mygo.PathResources)
	if err != nil {
		return nil, err
	}
	b := &bridge{store: store.Store{Dir: dir}, packs: store.Packs{Dir: models}, ai: map[string]*helper{}, up: map[string]*upload{}}
	for _, kind := range []string{"vision", "speech"} {
		b.ai[kind] = &helper{kind: kind, dlls: filepath.Join(res, kind), log: b.log}
	}
	return b, json.Unmarshal(packList, &b.packs.List)
}

func (b *bridge) log(text string) {
	b.store.Log("Photocutera "+mygo.App.Version()+", "+text, time.Now())
}

func (b *bridge) close() {
	b.mu.Lock()
	for _, u := range b.up {
		u.w.CloseWithError(errors.New("closed"))
		<-u.done
	}
	b.mu.Unlock()
	for _, h := range b.ai {
		h.stop()
	}
}

func (b *bridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Bad request", http.StatusMethodNotAllowed)
		return
	}
	out, err := b.call(r.Context(), strings.TrimPrefix(r.URL.Path, "/pc/"), r)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	switch v := out.(type) {
	case []byte:
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Write(v)
	default:
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	}
}

func (b *bridge) call(ctx context.Context, name string, r *http.Request) (any, error) {
	q := r.URL.Query()
	id, ext := q.Get("id"), q.Get("ext")
	body := func(v any) error { return json.NewDecoder(r.Body).Decode(v) }
	switch name {
	case "saveAsset":
		return true, b.receive(r, func(f io.Reader) error { return b.store.SaveAsset(id, ext, f) })
	case "loadAsset":
		p, err := b.store.AssetPath(id, ext)
		if err != nil {
			return nil, err
		}
		return piece(p, q.Get("at"))
	case "cleanMedia":
		var keep []string
		if err := body(&keep); err != nil {
			return nil, err
		}
		return b.store.CleanMedia(keep, time.Now()), nil
	case "saveProject":
		var p struct{ JSON, Thumb string }
		if err := body(&p); err != nil {
			return nil, err
		}
		return true, b.store.SaveProject(id, p.JSON, p.Thumb)
	case "loadProject":
		return b.store.LoadProject(id)
	case "deleteProject":
		return true, b.store.DeleteProject(id)
	case "version":
		return mygo.App.Version(), nil
	case "log":
		text, err := io.ReadAll(io.LimitReader(r.Body, 16<<10))
		if err != nil {
			return nil, err
		}
		return true, b.store.Log(string(text), time.Now())
	case "openIssue": // without the log, because Windows opens no address much longer than 2000 characters
		return true, mygo.Shell.OpenExternal("https://github.com/skadut/phocutera/issues/new?" + url.Values{
			"title": {"Problem in Photocutera " + mygo.App.Version()},
			"body":  {"What were you doing when it went wrong?\n\n\n\nThe log. Click under this line and press Ctrl+V:\n\n"},
		}.Encode())
	case "readLog":
		return b.store.ReadLog(), nil
	case "listProjects":
		return b.store.ListProjects(), nil
	case "loadStickers":
		return b.store.LoadList("stickers.json")
	case "loadPresets":
		return b.store.LoadList("presets.json")
	case "saveStickers", "savePresets":
		var s string
		if err := body(&s); err != nil {
			return nil, err
		}
		return true, b.store.SaveList(map[string]string{"saveStickers": "stickers.json", "savePresets": "presets.json"}[name], s)
	case "exportTo":
		var names []string
		if err := body(&names); err != nil {
			return nil, err
		}
		return b.exportTo(names)
	case "exportFile":
		return true, b.receive(r, func(f io.Reader) error { return b.exportFile(q.Get("i"), f) })
	case "exportProject":
		b.mu.Lock()
		to := b.export
		b.mu.Unlock()
		if len(to) != 1 {
			return nil, errors.New("Bad request")
		}
		return true, b.store.SaveFile(id, to[0])
	case "chooseProject":
		return b.chooseProject()
	case "openProject":
		b.mu.Lock()
		from := b.open
		b.open = ""
		b.mu.Unlock()
		if from == "" {
			return nil, errors.New("Bad request")
		}
		return b.store.OpenFile(from, time.Now())
	case "exportDone":
		b.mu.Lock()
		to := b.export
		b.export = nil
		b.mu.Unlock()
		if len(to) > 0 && os.Getenv("PHOTOCUTERA_EXPORT") == "" {
			mygo.Shell.ShowItemInFolder(to[0])
		}
		return true, nil
	case "hasPack":
		return b.packs.Has(id), nil
	case "getPack":
		return true, b.packs.Get(ctx, id, func(p float64) { packEvent.Emit(b.win, p) })
	case "ai":
		return b.runAI(q.Get("kind"), q.Get("job"), r)
	}
	return nil, errors.New("Bad request")
}

// receive hands the parts of an upload to save as one stream. The part marked last waits for save to finish.
func (b *bridge) receive(r *http.Request, save func(io.Reader) error) error {
	q := r.URL.Query()
	key := q.Get("up")
	b.mu.Lock()
	u := b.up[key]
	if u == nil && q.Get("first") == "true" {
		from, to := io.Pipe()
		u = &upload{w: to, done: make(chan error, 1)}
		b.up[key] = u
		go func() {
			err := save(from)
			from.Close() // a file that is already stored is not read to its end
			u.done <- err
		}()
	}
	b.mu.Unlock()
	if u == nil {
		return errors.New("Bad request")
	}
	_, err := io.Copy(u.w, r.Body)
	broken := err != nil && !errors.Is(err, io.ErrClosedPipe)
	if !broken && q.Get("last") != "true" {
		return nil
	}
	b.mu.Lock()
	delete(b.up, key)
	b.mu.Unlock()
	u.w.CloseWithError(err) // nil means the end of the file
	if e := <-u.done; e != nil {
		return e
	}
	if broken {
		return err
	}
	return nil
}

// piece reads one part of a file. A part shorter than the others is the last.
func piece(path, at string) ([]byte, error) {
	from, err := strconv.ParseInt(at, 10, 64)
	if err != nil {
		return nil, errors.New("Bad request")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.NewSectionReader(f, from, part))
}

func (b *bridge) exportTo(names []string) (bool, error) {
	if len(names) == 0 {
		return false, errors.New("Nothing to export")
	}
	for i, n := range names {
		names[i] = filepath.Base(n)
	}
	pictures, _ := mygo.App.Path(mygo.PathPictures)
	var to []string
	if dir := os.Getenv("PHOTOCUTERA_EXPORT"); dir != "" {
		for _, n := range names {
			to = append(to, filepath.Join(dir, n))
		}
	} else if len(names) == 1 {
		ext := filepath.Ext(names[0])
		p, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: b.win, DefaultPath: filepath.Join(pictures, names[0]), Filters: []mygo.FileFilter{{Name: strings.ToUpper(strings.TrimPrefix(ext, ".")), Extensions: []string{strings.TrimPrefix(ext, ".")}}}})
		if err != nil || p == "" {
			return false, err
		}
		to = []string{p}
	} else {
		p, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: b.win, Title: "Choose a folder for the slides", DefaultPath: pictures, Directory: true, CreateDirectories: true})
		if err != nil || len(p) == 0 {
			return false, err
		}
		for _, n := range names {
			to = append(to, store.FreeName(p[0], n))
		}
	}
	b.mu.Lock()
	b.export = to
	b.mu.Unlock()
	return true, nil
}

func (b *bridge) chooseProject() (bool, error) {
	p := []string{os.Getenv("PHOTOCUTERA_OPEN")}
	if p[0] == "" {
		var err error
		p, err = mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: b.win, Title: "Open a project file", Filters: []mygo.FileFilter{{Name: "Photocutera project", Extensions: []string{"photocutera"}}}})
		if err != nil || len(p) == 0 {
			return false, err
		}
	}
	b.mu.Lock()
	b.open = p[0]
	b.mu.Unlock()
	return true, nil
}

func (b *bridge) exportFile(index string, from io.Reader) error {
	b.mu.Lock()
	i, err := strconv.Atoi(index)
	if err != nil || i < 0 || i >= len(b.export) {
		b.mu.Unlock()
		return errors.New("Bad request")
	}
	to := b.export[i]
	b.mu.Unlock()
	// Written beside the target first, so a full disk never leaves half a file under the real name.
	f, err := os.CreateTemp(filepath.Dir(to), ".photocutera-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = io.Copy(f, from)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return fmt.Errorf("Could not save %s: %w", filepath.Base(to), err)
	}
	return os.Rename(f.Name(), to)
}

var language = regexp.MustCompile(`^[a-z]{0,3}$`)

func (b *bridge) runAI(kind, job string, r *http.Request) (any, error) {
	h, q := b.ai[kind], r.URL.Query()
	if h == nil {
		return nil, errors.New("Bad request")
	}
	data, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	w, _ := strconv.Atoi(q.Get("w"))
	height, _ := strconv.Atoi(q.Get("h"))
	x, errX := strconv.ParseFloat(q.Get("x"), 64)
	y, errY := strconv.ParseFloat(q.Get("y"), 64)
	if job == "pick" && (errX != nil || errY != nil) {
		return nil, errors.New("Bad request")
	}
	if !language.MatchString(q.Get("language")) {
		return nil, errors.New("Bad request")
	}
	a, err := h.ask(request{Job: job, Models: b.packs.Dir, Data: data, W: w, H: height, X: x, Y: y, Reset: q.Get("reset") == "true", Language: q.Get("language")})
	if err != nil {
		return nil, err
	}
	if job == "transcribe" {
		return a.Lines, nil
	}
	return a.Data, nil
}
