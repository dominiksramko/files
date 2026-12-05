package thumbs

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/color/palette"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"testing"

	"golang.org/x/image/bmp"
	"golang.org/x/image/tiff"
)

// The tests run as on a server with 1 GB free, whatever the machine running them
// has: one that is building and testing everything has much less.
func TestMain(m *testing.M) {
	freeMemory = func() (int64, bool) { return 1 << 30, true }
	os.Exit(m.Run())
}

// withFreeMemory makes it seem, for one test, that free bytes are free (known:
// that the system says so at all).
func withFreeMemory(t *testing.T, free int64, known bool) {
	t.Helper()
	original := freeMemory
	freeMemory = func() (int64, bool) { return free, known }
	t.Cleanup(func() { freeMemory = original })
}

// allocatedBy returns how many bytes work allocates, kept or not.
func allocatedBy(work func()) int64 {
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	work()
	runtime.ReadMemStats(&after)
	return int64(after.TotalAlloc - before.TotalAlloc)
}

// blackPNG returns a PNG that is all black: a few bytes for any size.
func blackPNG(width, height int, transparent bool) []byte {
	var file bytes.Buffer
	chunk := func(name string, content []byte) {
		binary.Write(&file, binary.BigEndian, uint32(len(content)))
		named := append([]byte(name), content...)
		file.Write(named)
		binary.Write(&file, binary.BigEndian, crc32.ChecksumIEEE(named))
	}
	file.WriteString("\x89PNG\r\n\x1a\n")
	header := binary.BigEndian.AppendUint32(nil, uint32(width))
	header = binary.BigEndian.AppendUint32(header, uint32(height))
	chunk("IHDR", append(header, 1, 0, 0, 0, 0)) // one bit of grey per pixel
	if transparent {
		chunk("tRNS", []byte{0, 0})
	}
	var packed bytes.Buffer
	packer := zlib.NewWriter(&packed)
	row := make([]byte, 1+(width+7)/8)
	for range height {
		packer.Write(row)
	}
	packer.Close()
	chunk("IDAT", packed.Bytes())
	chunk("IEND", nil)
	return file.Bytes()
}

func writeFile(t *testing.T, name string, content []byte) (path string) {
	t.Helper()
	path = filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestAPictureThatTakesTooMuchMemoryIsNotDecoded(t *testing.T) {
	bomb := blackPNG(20000, 20000, false)
	if len(bomb) > 100<<10 {
		t.Fatalf("the file has %d bytes, and is meant to be small", len(bomb))
	}
	path := writeFile(t, "bomb.png", bomb)
	var err error
	allocated := allocatedBy(func() { err = generateThumb(path, testOutputs(t)) })
	if !errors.Is(err, errTooLarge) {
		t.Errorf("err = %v, want errTooLarge", err)
	}
	if allocated > 10<<20 {
		t.Errorf("refusing it took %d MB", allocated>>20)
	}

	// A large one that is worth it still gets its thumbnails, on a server with 1 GB free.
	if err := generateThumb(writeFile(t, "large.png", blackPNG(6000, 4000, false)), testOutputs(t)); err != nil {
		t.Errorf("24 megapixels: %v", err)
	}
}

func TestAPictureMayTakeHalfOfWhatIsFree(t *testing.T) {
	content := blackPNG(6000, 4000, false)
	needed, err := decodeMemory(bytes.NewReader(content))
	if err != nil {
		t.Fatal(err)
	}
	photo := writeFile(t, "photo.png", content)

	withFreeMemory(t, 2*needed-(1<<20), true)
	if err := generateThumb(photo, testOutputs(t)); !errors.Is(err, errTooLarge) {
		t.Errorf("with a little less than twice what it takes free: %v, want errTooLarge", err)
	}
	withFreeMemory(t, 2*needed, true)
	if err := generateThumb(photo, testOutputs(t)); err != nil {
		t.Errorf("with twice what it takes free: %v", err)
	}

	// Never more than the most one picture may take, which is also what it may take
	// where the system doesn't say what is free.
	withFreeMemory(t, 64<<30, true)
	if allowed := allowedDecodeMemory(); allowed != maxDecodeMemory {
		t.Errorf("with 64 GB free: %d MB, want %d MB", allowed>>20, maxDecodeMemory>>20)
	}
	withFreeMemory(t, 0, false)
	if allowed := allowedDecodeMemory(); allowed != maxDecodeMemory {
		t.Errorf("where the system doesn't say: %d MB, want %d MB", allowed>>20, maxDecodeMemory>>20)
	}
}

// The estimate is compared with what decoding really allocates, for every kind of
// picture the decoders unpack differently.
func TestDecodeMemoryIsAboutWhatDecodingTakes(t *testing.T) {
	const width, height = 1600, 1200
	bounds := image.Rect(0, 0, width, height)
	grey, grey16, coloured, deep, indexed := image.NewGray(bounds), image.NewGray16(bounds), image.NewNRGBA(bounds), image.NewNRGBA64(bounds), image.NewPaletted(bounds, palette.Plan9)
	for y := range height {
		for x := range width {
			shade := uint8(x*y>>8 + x)
			grey.SetGray(x, y, color.Gray{Y: shade})
			coloured.SetNRGBA(x, y, color.NRGBA{R: shade, G: uint8(x), B: uint8(y), A: uint8(200 + x%50)})
		}
	}
	encoders := map[string]func(io.Writer) error{
		"grey png":     func(w io.Writer) error { return png.Encode(w, grey) },
		"16-bit png":   func(w io.Writer) error { return png.Encode(w, grey16) },
		"png":          func(w io.Writer) error { return png.Encode(w, coloured) },
		"64-bit png":   func(w io.Writer) error { return png.Encode(w, deep) },
		"indexed png":  func(w io.Writer) error { return png.Encode(w, indexed) },
		"jpeg":         func(w io.Writer) error { return jpeg.Encode(w, coloured, nil) },
		"grey jpeg":    func(w io.Writer) error { return jpeg.Encode(w, grey, nil) },
		"gif":          func(w io.Writer) error { return gif.Encode(w, indexed, nil) },
		"bmp":          func(w io.Writer) error { return bmp.Encode(w, coloured) },
		"tiff":         func(w io.Writer) error { return tiff.Encode(w, coloured, nil) },
		"tiff 64-bit":  func(w io.Writer) error { return tiff.Encode(w, deep, nil) },
		"indexed tiff": func(w io.Writer) error { return tiff.Encode(w, indexed, nil) },
	}
	for name, encode := range encoders {
		var file bytes.Buffer
		if err := encode(&file); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		checkDecodeMemory(t, name, file.Bytes())
	}
	checkDecodeMemory(t, "grey png with a transparent colour", blackPNG(width, height, true))
}

func TestDecodeMemoryOfPicturesOnlyToolsMake(t *testing.T) {
	if _, err := exec.LookPath("convert"); err != nil {
		t.Skip("needs ImageMagick")
	}
	dir := t.TempDir()
	source := filepath.Join(dir, "source.png")
	file, _ := os.Create(source)
	noise := image.NewNRGBA(image.Rect(0, 0, 1600, 1200))
	for at := range noise.Pix {
		noise.Pix[at] = uint8(at * at >> 5)
	}
	png.Encode(file, noise)
	file.Close()
	for name, args := range map[string][]string{
		"4:2:0.jpg":             {"-sampling-factor", "4:2:0"},
		"4:4:4.jpg":             {"-sampling-factor", "4:4:4"},
		"progressive-4:2:0.jpg": {"-sampling-factor", "4:2:0", "-interlace", "JPEG"},
		"progressive-4:4:4.jpg": {"-sampling-factor", "4:4:4", "-interlace", "JPEG"},
		"cmyk.jpg":              {"-colorspace", "CMYK"},
		"lossy.webp":            {"-alpha", "off"},
		"lossless.webp":         {"-define", "webp:lossless=true"},
	} {
		path := filepath.Join(dir, name)
		if out, err := exec.Command("convert", append(append([]string{source}, args...), path)...).CombinedOutput(); err != nil {
			t.Errorf("%s: %v %s", name, err, out)
			continue
		}
		content, _ := os.ReadFile(path)
		checkDecodeMemory(t, name, content)
	}
}

func checkDecodeMemory(t *testing.T, name string, content []byte) {
	t.Helper()
	estimate, err := decodeMemory(bytes.NewReader(content))
	if err != nil {
		t.Errorf("%s: %v", name, err)
		return
	}
	var src image.Image
	taken := allocatedBy(func() { src, _, err = image.Decode(bytes.NewReader(content)) })
	if err != nil {
		t.Errorf("%s: %v", name, err)
		return
	}
	size := src.Bounds().Size()
	estimate -= int64(scalingMemory(size.X, size.Y))
	const slack = 1 << 20
	if taken > estimate+estimate/4+slack || estimate > 5*taken {
		t.Errorf("decoding a %s takes %d KB, estimated %d KB", name, taken>>10, estimate>>10)
	}
}

func TestDecodeMemoryExpectsTheWorstOfAHeaderItCantRead(t *testing.T) {
	var file bytes.Buffer
	jpeg.Encode(&file, image.NewNRGBA(image.Rect(0, 0, 1000, 800)), nil)
	plain, _ := jpegBytesPerPixel(bytes.NewReader(file.Bytes()), color.YCbCrModel)
	if plain != 1.5 {
		t.Errorf("an ordinary JPEG: %v bytes per pixel, want 1.5", plain)
	}
	// A fill byte before the marker, which decoders skip.
	padded := append([]byte{0xFF, 0xD8, 0xFF}, file.Bytes()[2:]...)
	if worst, _ := jpegBytesPerPixel(bytes.NewReader(padded), color.YCbCrModel); worst != 20 {
		t.Errorf("an odd JPEG: %v bytes per pixel, want 20", worst)
	}
}

func TestScalingMemoryIsWhatScalingTakes(t *testing.T) {
	src := image.NewYCbCr(image.Rect(0, 0, 3000, 2000), image.YCbCrSubsampleRatio420)
	estimate := int64(scalingMemory(3000, 2000))
	if taken := allocatedBy(func() { scaleForThumbs(src) }); taken > estimate+estimate/4 || estimate > 2*taken {
		t.Errorf("scaling takes %d KB, estimated %d KB", taken>>10, estimate>>10)
	}
}

func TestANarrowPictureCountsWhatItIsCopied(t *testing.T) {
	// Too narrow to be scaled down first: the checkerboard is as large as it is.
	if got := scalingMemory(300, 1_000_000); got < 300*1_000_000*4 {
		t.Errorf("%v bytes", got)
	}
	// Both thumbnails of a very tall one still work.
	if err := generateThumb(writeFile(t, "tall.png", blackPNG(10, 30000, false)), testOutputs(t)); err != nil {
		t.Error(err)
	}
}

func TestMemoryAvailable(t *testing.T) {
	const gigabyte = 1 << 30
	write := func(dir, name, content string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	meminfo := "MemTotal:  8388608 kB\nMemFree:  100 kB\nMemAvailable:   4194304 kB\n" // 4 GB
	for name, test := range map[string]struct {
		meminfo, limit, used, cached string
		want                         int64
		known                        bool
	}{
		"a machine":                      {meminfo, "", "", "", 4 * gigabyte, true},
		"a container without a limit":    {meminfo, "max", "1000", "0", 4 * gigabyte, true},
		"a container with a limit":       {meminfo, strconv.Itoa(2 * gigabyte), strconv.Itoa(gigabyte + gigabyte/2), strconv.Itoa(gigabyte), gigabyte + gigabyte/2, true},
		"a container that is over it":    {meminfo, strconv.Itoa(gigabyte), strconv.Itoa(2 * gigabyte), "0", 0, true},
		"a limit the machine can't give": {meminfo, strconv.Itoa(64 * gigabyte), "0", "0", 4 * gigabyte, true},
		"a system that doesn't say":      {"", "", "", "", 0, false},
	} {
		dir := t.TempDir()
		if test.meminfo != "" {
			write(dir, "meminfo", test.meminfo)
		}
		if test.limit != "" {
			write(dir, "memory.max", test.limit+"\n")
			write(dir, "memory.current", test.used+"\n")
			write(dir, "memory.stat", "anon 5\ninactive_file "+test.cached+"\n")
		}
		got, known := memoryAvailable(filepath.Join(dir, "meminfo"), dir)
		if known != test.known || known && got != test.want {
			t.Errorf("%s: %d, %v; want %d, %v", name, got, known, test.want, test.known)
		}
	}
}
