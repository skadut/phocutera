package store

import (
	"archive/tar"
	"compress/bzip2"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

type File struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
	Has    string `json:"has"`
}

type Packs struct {
	Dir    string
	List   map[string][]File
	Client *http.Client // nil means http.DefaultClient
}

// local is the path, under Dir, that proves a file is there: the unpacked folder for archives.
func (f File) local() string {
	if f.Has != "" {
		return f.Has
	}
	return f.Name
}

func (p Packs) Has(id string) bool {
	files, ok := p.List[id]
	if !ok {
		return false
	}
	for _, f := range files {
		if !exists(filepath.Join(p.Dir, f.local())) {
			return false
		}
	}
	return true
}

// Get downloads the missing files of pack id, checks each SHA-256 and unpacks archives.
// tell gets the progress from 0 to 1, at most every 150 ms.
func (p Packs) Get(ctx context.Context, id string, tell func(float64)) error {
	if err := validID(id); err != nil {
		return err
	}
	files, ok := p.List[id]
	if !ok {
		return fmt.Errorf("unknown pack %q", id)
	}
	client := p.Client
	if client == nil {
		client = http.DefaultClient
	}
	var total int64
	for _, f := range files {
		total += f.Size
	}
	if err := os.MkdirAll(p.Dir, 0o755); err != nil {
		return err
	}
	var done int64
	var last time.Time
	report := func(n int) {
		done += int64(n)
		if time.Since(last) > 150*time.Millisecond {
			last = time.Now()
			tell(float64(done) / float64(total))
		}
	}
	for _, f := range files {
		if exists(filepath.Join(p.Dir, f.local())) {
			done += f.Size
			continue
		}
		if err := p.fetch(ctx, client, f, report); err != nil {
			return err
		}
		if f.Has != "" {
			if err := p.unpack(f); err != nil {
				return err
			}
		}
	}
	return nil
}

// fetch downloads f to Dir/name.part, checks its SHA-256 and renames it to Dir/name.
// The part file is removed on any failure.
func (p Packs) fetch(ctx context.Context, client *http.Client, f File, count func(int)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.URL, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("server answered %d", resp.StatusCode)
	}
	part := filepath.Join(p.Dir, f.Name+".part")
	out, err := os.Create(part)
	if err != nil {
		return err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(out, h, tick(count)), resp.Body)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err == nil && hex.EncodeToString(h.Sum(nil)) != f.SHA256 {
		err = errors.New("the file did not match its checksum")
	}
	if err != nil {
		os.Remove(part)
		return err
	}
	return os.Rename(part, filepath.Join(p.Dir, f.Name))
}

// unpack extracts the archive Dir/f.Name into a temp folder, moves the folder named f.Has
// into Dir and removes the archive. The archive's top folder must be named f.Has.
func (p Packs) unpack(f File) error {
	arc := filepath.Join(p.Dir, f.Name)
	defer os.Remove(arc)
	in, err := os.Open(arc)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp, err := os.MkdirTemp(p.Dir, "unpack-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	if err := untar(bzip2.NewReader(in), tmp); err != nil {
		return err
	}
	return os.Rename(filepath.Join(tmp, f.Has), filepath.Join(p.Dir, f.Has))
}

// tick counts the bytes written through it.
type tick func(int)

func (t tick) Write(b []byte) (int, error) {
	t(len(b))
	return len(b), nil
}

// untar writes a plain (already decompressed) tar stream under dst.
// Only folders and regular files are allowed, and no entry may leave dst.
func untar(r io.Reader, dst string) error {
	tr := tar.NewReader(r)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if !filepath.IsLocal(h.Name) {
			return fmt.Errorf("unsafe path in archive: %q", h.Name)
		}
		t := filepath.Join(dst, h.Name)
		switch h.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(t, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(t), 0o755); err != nil {
				return err
			}
			f, err := os.OpenFile(t, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
			if err != nil {
				return err
			}
			_, err = io.Copy(f, tr)
			if cerr := f.Close(); err == nil {
				err = cerr
			}
			if err != nil {
				return err
			}
		default:
			return fmt.Errorf("unsupported entry in archive: %q", h.Name)
		}
	}
}
