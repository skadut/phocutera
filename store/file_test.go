package store

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func sum(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }

func projectFile(t *testing.T) (photo, file string) {
	t.Helper()
	root := t.TempDir()
	photo = sum("photo")
	put(t, root, "media/"+photo+".jpg", "photo")
	put(t, root, "projects/p1.json", `{"id":"p1","name":"Trip","W":1080,"H":1350,"slides":[{"id":"a"}],"layers":[{"src":"`+photo+`","x":1.5}],"files":[{"id":"`+photo+`","name":"a.jpg","ext":"jpg"}]}`)
	put(t, root, "projects/p1.png", "png")
	file = filepath.Join(t.TempDir(), "Trip.photocutera")
	if err := (Store{Dir: root}).SaveFile("p1", file); err != nil {
		t.Fatal(err)
	}
	return photo, file
}

func TestProjectFileOpensOnAnotherPC(t *testing.T) {
	photo, file := projectFile(t)
	other := Store{Dir: t.TempDir()}
	id, err := other.OpenFile(file, time.Now())
	if err != nil || id != "p1" {
		t.Fatal(id, err)
	}
	if b, _ := os.ReadFile(filepath.Join(other.Dir, "media", photo+".jpg")); string(b) != "photo" {
		t.Fatalf("photo is %q", b)
	}
	again, err := other.OpenFile(file, time.Now())
	if err != nil || again == "p1" {
		t.Fatal("the second time must not replace the first project", again, err)
	}
	l := other.ListProjects()
	if len(l) != 2 || l[0].Name+l[1].Name != "Trip copyTrip" && l[0].Name+l[1].Name != "TripTrip copy" {
		t.Fatalf("%+v", l)
	}
	if got := other.CleanMedia(nil, time.Now().Add(time.Hour)); len(got) != 0 {
		t.Fatal("clean-up deleted a photo the opened project uses", got)
	}
}

// rewrite copies the project file with one entry changed.
func rewrite(t *testing.T, file, entry string, change func(string) string) string {
	t.Helper()
	r, err := zip.OpenReader(file)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	out := filepath.Join(t.TempDir(), "x.photocutera")
	f, _ := os.Create(out)
	defer f.Close()
	w := zip.NewWriter(f)
	for _, e := range r.File {
		s, _ := e.Open()
		b, _ := io.ReadAll(s)
		if strings.HasPrefix(e.Name, entry) {
			b = []byte(change(string(b)))
		}
		d, _ := w.CreateHeader(&zip.FileHeader{Name: e.Name, Method: zip.Store})
		d.Write(b)
	}
	w.Close()
	return out
}

func TestBadProjectFilesLeaveNothingBehind(t *testing.T) {
	photo, file := projectFile(t)
	text := put(t, t.TempDir(), "x.photocutera", "not a zip")
	for name, f := range map[string]string{
		"not a zip":     text,
		"changed photo": rewrite(t, file, "media/", func(string) string { return "other" }),
		"path as id":    rewrite(t, file, "project.json", func(s string) string { return strings.Replace(s, `"id":"p1"`, `"id":"../p1"`, 1) }),
		"path as photo": rewrite(t, file, "project.json", func(s string) string { return strings.ReplaceAll(s, photo, "../../evil") }),
		"no layers":     rewrite(t, file, "project.json", func(s string) string { return strings.Replace(s, "layers", "other", 1) }),
	} {
		s := Store{Dir: t.TempDir()}
		if id, err := s.OpenFile(f, time.Now()); err == nil {
			t.Error(name, "opened as", id)
		}
		for _, d := range []string{"projects", "media"} {
			if e, _ := os.ReadDir(filepath.Join(s.Dir, d)); len(e) > 0 {
				t.Error(name, "left", e[0].Name(), "in", d)
			}
		}
	}
}
