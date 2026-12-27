package store

import (
	"archive/zip"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"os"
	"path/filepath"
	"time"
)

// A project file is a ZIP with project.json, thumb.png and media/<id>.<ext>. The id is the SHA-256 of the media file.

var (
	errNotOurs = errors.New("This is not a Photocutera project file")
	errDamaged = errors.New("The project file is damaged. Copy it to this PC again")
)

const maxText = 64 << 20 // for project.json and the thumb, which are read into memory

type mediaRef struct{ ID, Ext string }

// SaveFile writes the stored project and every original it uses to one file.
func (s Store) SaveFile(id, to string) error {
	if err := validID(id); err != nil {
		return err
	}
	r, w := io.Pipe()
	defer r.Close()
	go func() { w.CloseWithError(s.pack(id, w)) }()
	return writeAtomic(to, r)
}

func (s Store) pack(id string, to io.Writer) error {
	data, err := s.LoadProject(id)
	if err != nil {
		return err
	}
	var p struct{ Files []mediaRef }
	if err := json.Unmarshal([]byte(data), &p); err != nil {
		return err
	}
	z := zip.NewWriter(to)
	add := func(name, path string) error {
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		// Stored, not packed: photos and videos are compressed already.
		w, err := z.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store, Modified: time.Now()})
		if err == nil {
			_, err = io.Copy(w, f)
		}
		return err
	}
	base := filepath.Join(s.Dir, "projects", id)
	if err := add("project.json", base+".json"); err != nil {
		return err
	}
	if err := add("thumb.png", base+".png"); err != nil {
		return err
	}
	for _, m := range p.Files {
		path, err := s.AssetPath(m.ID, m.Ext)
		if err != nil {
			return err
		}
		if err := add("media/"+m.ID+"."+m.Ext, path); err != nil {
			return fmt.Errorf("A photo or video of this project is missing: %w", err)
		}
	}
	return z.Close()
}

// OpenFile adds the project in a project file to the store and returns its id. A project that is here already is kept, and the new one becomes a copy.
// The file can come from anywhere, so nothing in it is trusted: names, sizes and contents are all checked.
func (s Store) OpenFile(path string, now time.Time) (string, error) {
	z, err := zip.OpenReader(path)
	if err != nil {
		return "", errNotOurs
	}
	defer z.Close()
	in := map[string]*zip.File{}
	for _, f := range z.File {
		in[f.Name] = f
	}
	data, err := text(in["project.json"])
	if err != nil {
		return "", err
	}
	thumb, err := text(in["thumb.png"])
	if err != nil {
		return "", err
	}
	var p map[string]any
	var typed struct {
		ID, Name string
		W, H     float64
		Slides   []map[string]any
		Files    []mediaRef
	}
	if json.Unmarshal(data, &p) != nil || json.Unmarshal(data, &typed) != nil || projectRefs(data, map[string]bool{}) != nil {
		return "", errDamaged
	}
	if validID(typed.ID) != nil || len(typed.Slides) == 0 || typed.W < 1 || typed.H < 1 {
		return "", errDamaged
	}
	for _, m := range typed.Files {
		f := in["media/"+m.ID+"."+m.Ext]
		if f == nil || f.Method != zip.Store || !assetRe.MatchString(m.ID+"."+m.Ext) {
			return "", errDamaged
		}
		r, err := f.Open()
		if err != nil {
			return "", errDamaged
		}
		err = s.SaveAsset(m.ID, m.Ext, &checked{r: r, sum: sha256.New(), want: m.ID})
		r.Close()
		if err != nil {
			return "", err
		}
	}
	id := typed.ID
	if exists(filepath.Join(s.Dir, "projects", id+".json")) {
		b := make([]byte, 8)
		rand.Read(b)
		id = hex.EncodeToString(b)
		p["name"] = typed.Name + " copy"
	}
	p["id"], p["savedAt"] = id, now.UnixMilli()
	out, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	return id, s.writeProject(id, out, thumb)
}

func text(f *zip.File) ([]byte, error) {
	if f == nil {
		return nil, errNotOurs
	}
	r, err := f.Open()
	if err != nil {
		return nil, errDamaged
	}
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, maxText+1))
	if err != nil || len(b) > maxText {
		return nil, errDamaged
	}
	return b, nil
}

// checked fails at the end of the stream when the content is not the one its name promises.
type checked struct {
	r    io.Reader
	sum  hash.Hash
	want string
}

func (c *checked) Read(b []byte) (int, error) {
	n, err := c.r.Read(b)
	c.sum.Write(b[:n])
	if err != nil && (err != io.EOF || hex.EncodeToString(c.sum.Sum(nil)) != c.want) {
		return n, errDamaged
	}
	return n, err
}
