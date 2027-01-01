// Package store keeps the app's data folder: media, projects and stickers.
package store

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

type Store struct{ Dir string }

var (
	idRe     = regexp.MustCompile(`^[a-z0-9]{1,64}$`)
	extRe    = regexp.MustCompile(`^[a-z0-9]{0,5}$`)
	assetRe  = regexp.MustCompile(`^[a-f0-9]{64}\.[a-z0-9]{0,5}$`)
	reserved = regexp.MustCompile(`^(con|nul|prn|aux|com[1-9]|lpt[1-9])$`)
)

const fresh = time.Minute

var errBad = errors.New("bad data file")

// validID also rejects Windows device names, so an id is always a safe file name.
func validID(id string) error {
	if !idRe.MatchString(id) || reserved.MatchString(id) {
		return fmt.Errorf("bad id %q", id)
	}
	return nil
}

func validExt(ext string) error {
	if !extRe.MatchString(ext) {
		return fmt.Errorf("bad extension %q", ext)
	}
	return nil
}

// writeAtomic streams r into a temp file beside path, then renames it over path.
func writeAtomic(path string, r io.Reader) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name()) // no-op once renamed
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		return err
	}
	err = f.Sync() // on the disk before it replaces the old file, or a power cut could leave an empty one
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// SaveAsset refreshes the times of an existing asset without reading r.
func (s Store) SaveAsset(id, ext string, r io.Reader) error {
	p, err := s.AssetPath(id, ext)
	if err != nil {
		return err
	}
	now := time.Now()
	if os.Chtimes(p, now, now) == nil {
		return nil
	}
	return writeAtomic(p, r)
}

func (s Store) AssetPath(id, ext string) (string, error) {
	if err := validID(id); err != nil {
		return "", err
	}
	if err := validExt(ext); err != nil {
		return "", err
	}
	return filepath.Join(s.Dir, "media", id+"."+ext), nil
}

// CleanMedia deletes media files that no project, sticker or keep id names and that are older than a minute.
// Any unreadable or odd JSON aborts the run with nothing deleted.
func (s Store) CleanMedia(keep []string, now time.Time) []string {
	out := []string{}
	s.sweep(now)
	used, err := s.usedIDs(keep)
	if err != nil {
		return out
	}
	dir := filepath.Join(s.Dir, "media")
	entries, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return out
	}
	for _, e := range entries {
		n := e.Name()
		if !assetRe.MatchString(n) || used[n[:64]] {
			continue
		}
		f := filepath.Join(dir, n)
		a, err := os.Stat(f)
		if err != nil || !a.Mode().IsRegular() || now.Sub(a.ModTime()) < fresh {
			continue
		}
		// Re-check: a SaveAsset may have refreshed the file meanwhile.
		b, err := os.Stat(f)
		if err != nil || !b.ModTime().Equal(a.ModTime()) || now.Sub(b.ModTime()) < fresh {
			continue
		}
		if os.Remove(f) == nil {
			out = append(out, n[:64])
		}
	}
	return out
}

// sweep deletes temp files that a crash left behind. An hour is longer than any save takes.
func (s Store) sweep(now time.Time) {
	for _, d := range []string{"", "media", "projects"} {
		left, _ := filepath.Glob(filepath.Join(s.Dir, d, "*.[0-9]*.tmp")) // a folder name with [ ] in it only means nothing is found
		for _, f := range left {
			if i, err := os.Stat(f); err == nil && i.Mode().IsRegular() && now.Sub(i.ModTime()) > time.Hour {
				os.Remove(f)
			}
		}
	}
}

// usedIDs collects the ids that projects, stickers and keep name. Any odd JSON is an error.
func (s Store) usedIDs(keep []string) (map[string]bool, error) {
	used := map[string]bool{}
	for _, k := range keep {
		used[k] = true
	}
	dir := filepath.Join(s.Dir, "projects")
	entries, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, err
		}
		if err := projectRefs(b, used); err != nil {
			return nil, err
		}
	}
	var st any = []any{}
	if b, err := os.ReadFile(filepath.Join(s.Dir, "stickers.json")); err == nil {
		if err := json.Unmarshal(b, &st); err != nil {
			return nil, err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	list, ok := st.([]any)
	if !ok {
		return nil, errBad
	}
	for _, x := range list {
		if err := addRefs(used, x, "id"); err != nil {
			return nil, err
		}
	}
	return used, nil
}

// projectRefs adds the media ids that one project names.
func projectRefs(b []byte, used map[string]bool) error {
	var p any
	if err := json.Unmarshal(b, &p); err != nil {
		return err
	}
	m, ok := p.(map[string]any)
	if !ok {
		return errBad
	}
	layers, ok := m["layers"].([]any)
	if !ok {
		return errBad
	}
	if files, has := m["files"]; has {
		fa, ok := files.([]any)
		if !ok {
			return errBad
		}
		for _, x := range fa {
			if err := addRefs(used, x, "id"); err != nil {
				return err
			}
		}
	}
	for _, l := range layers {
		if err := addRefs(used, l, "src", "matte", "focus"); err != nil {
			return err
		}
	}
	return nil
}

// addRefs adds the string values of keys in v. A null entry is an error, as it was for the JS version.
func addRefs(used map[string]bool, v any, keys ...string) error {
	if v == nil {
		return errBad
	}
	m, ok := v.(map[string]any)
	if !ok {
		return nil
	}
	for _, k := range keys {
		if s, ok := m[k].(string); ok {
			used[s] = true
		}
	}
	return nil
}

// SaveProject writes the project JSON and its thumb, a data:image/png;base64 URL.
func (s Store) SaveProject(id, data, thumb string) error {
	if err := validID(id); err != nil {
		return err
	}
	parts := strings.Split(thumb, ",")
	if len(parts) < 2 {
		return errors.New("bad thumb")
	}
	png, err := base64.StdEncoding.DecodeString(parts[1])
	if err != nil {
		return err
	}
	return s.writeProject(id, []byte(data), png)
}

func (s Store) writeProject(id string, data, png []byte) error {
	dir := filepath.Join(s.Dir, "projects")
	if err := writeAtomic(filepath.Join(dir, id+".json"), bytes.NewReader(data)); err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dir, id+".png"), bytes.NewReader(png))
}

func (s Store) LoadProject(id string) (string, error) {
	if err := validID(id); err != nil {
		return "", err
	}
	b, err := os.ReadFile(filepath.Join(s.Dir, "projects", id+".json"))
	return string(b), err
}

func (s Store) DeleteProject(id string) error {
	if err := validID(id); err != nil {
		return err
	}
	for _, x := range []string{".json", ".png"} {
		if err := os.Remove(filepath.Join(s.Dir, "projects", id+x)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

type Project struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	SavedAt int64  `json:"savedAt"`
	Slides  int    `json:"slides"`
	Thumb   string `json:"thumb"`
}

// ListProjects returns the readable projects, newest first. Broken ones are skipped.
func (s Store) ListProjects() []Project {
	out := []Project{}
	entries, err := os.ReadDir(filepath.Join(s.Dir, "projects"))
	if err != nil {
		return out
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		if p, err := s.readProject(e.Name()); err == nil {
			out = append(out, p)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].SavedAt > out[j].SavedAt })
	return out
}

func (s Store) readProject(file string) (Project, error) {
	b, err := os.ReadFile(filepath.Join(s.Dir, "projects", file))
	if err != nil {
		return Project{}, err
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		return Project{}, err
	}
	// The id comes from the file, so it must pass validID before it becomes a path.
	id, _ := m["id"].(string)
	if err := validID(id); err != nil {
		return Project{}, err
	}
	slides, ok := m["slides"].([]any)
	if !ok {
		return Project{}, errBad
	}
	name, _ := m["name"].(string)
	savedAt, _ := m["savedAt"].(float64) // may be a float or missing
	png, err := os.ReadFile(filepath.Join(s.Dir, "projects", id+".png"))
	if err != nil {
		return Project{}, err
	}
	return Project{
		ID:      id,
		Name:    name,
		SavedAt: int64(savedAt),
		Slides:  len(slides),
		Thumb:   "data:image/png;base64," + base64.StdEncoding.EncodeToString(png),
	}, nil
}

// LoadList reads one of the app's own lists, such as stickers.json. A list never saved is empty.
func (s Store) LoadList(file string) (string, error) {
	b, err := os.ReadFile(filepath.Join(s.Dir, file))
	if errors.Is(err, fs.ErrNotExist) {
		return "[]", nil
	}
	return string(b), err
}

func (s Store) SaveList(file, data string) error {
	return writeAtomic(filepath.Join(s.Dir, file), strings.NewReader(data))
}

const maxLog = 512 << 10

// Log adds an entry to logs/errors.log. A full file becomes errors.old.log, so the two never grow much past a megabyte.
func (s Store) Log(text string, now time.Time) error {
	dir := filepath.Join(s.Dir, "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	p := filepath.Join(dir, "errors.log")
	if i, err := os.Stat(p); err == nil && i.Size() > maxLog {
		os.Rename(p, filepath.Join(dir, "errors.old.log"))
	}
	f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(f, "%s %s\n\n", now.Format("2006-01-02 15:04:05"), strings.TrimSpace(text))
	return errors.Join(err, f.Close())
}

// ReadLog returns every entry, oldest first, after the crashes MyGo itself wrote down.
func (s Store) ReadLog() string {
	var all strings.Builder
	for _, n := range []string{"crash.log", "errors.old.log", "errors.log"} {
		b, _ := os.ReadFile(filepath.Join(s.Dir, "logs", n))
		all.Write(b[max(0, len(b)-2*maxLog):])
	}
	return strings.ToValidUTF8(all.String(), "?")
}

// FreeName returns the first path in dir that is free: name, then "name (1).ext", "name (2).ext", ...
func FreeName(dir, name string) string {
	ext := filepath.Ext(name)
	if ext == name { // ".hidden" has no extension
		ext = ""
	}
	base := strings.TrimSuffix(name, ext)
	f := filepath.Join(dir, name)
	for i := 1; exists(f); i++ {
		f = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", base, i, ext))
	}
	return f
}
