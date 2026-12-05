package thumbs

import (
	"errors"
	"fmt"
	"image"
	"image/color"
	"io"
	"math"
	"os"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
)

// A picture of one colour is a tiny file and a huge amount of pixels: a PNG of
// 1 MB can hold 16000 × 16000 of them, a gigabyte once decoded. Running out of
// memory ends the whole server, so a file's header says beforehand what it
// would take (decodeMemory), and what is too much isn't decoded.
const (
	// maxDecodeMemory is the most one picture may take, whatever the machine has.
	// Enough for a JPEG of 200 megapixels, or a PNG of 100.
	maxDecodeMemory = 768 << 20
	// largeDecode: pictures that take more than this are decoded one at a time.
	largeDecode = 128 << 20
)

var errTooLarge = errors.New("too large for a thumbnail")

var largeDecodes sync.Mutex

// withDecodeMemory runs decode, which takes about needed bytes, unless that is
// more than there is.
func withDecodeMemory(needed int64, decode func() error) error {
	if needed > largeDecode {
		largeDecodes.Lock()
		defer largeDecodes.Unlock()
		// Given back before the next one starts, not whenever it suits.
		defer debug.FreeOSMemory()
	}
	if allowed := allowedDecodeMemory(); needed > allowed {
		return fmt.Errorf("%w: decoding it would take %d MB, at most %d MB may be used", errTooLarge, needed>>20, allowed>>20)
	}
	return decode()
}

// freeMemory is how much memory can still be taken (memoryAvailable). The tests
// set it, so that they don't depend on what the machine running them has free.
var freeMemory = func() (available int64, known bool) {
	return memoryAvailable("/proc/meminfo", "/sys/fs/cgroup")
}

// allowedDecodeMemory is what one picture may take now: never more than half of
// what is left.
func allowedDecodeMemory() int64 {
	if available, known := freeMemory(); known {
		return min(maxDecodeMemory, available/2)
	}
	return maxDecodeMemory
}

// memoryAvailable is how much memory can still be taken: what the machine has
// left, or the container's limit leaves, when that is less. known is false where
// neither says.
func memoryAvailable(meminfoPath, cgroupDir string) (available int64, known bool) {
	available = math.MaxInt64
	if kilobytes, ok := statValue(meminfoPath, "MemAvailable:"); ok {
		available, known = kilobytes<<10, true
	}
	limit, limited := fileValue(cgroupDir + "/memory.max") // "max" without a limit
	used, usedKnown := fileValue(cgroupDir + "/memory.current")
	if limited && usedKnown {
		// Files kept in memory count as used, but make room when it's needed.
		cached, _ := statValue(cgroupDir+"/memory.stat", "inactive_file")
		available, known = min(available, max(0, limit-used+cached)), true
	}
	return available, known
}

// statValue reads the number after name in a file of "name number" lines.
func statValue(path, name string) (int64, bool) {
	content, err := os.ReadFile(path)
	if err != nil {
		return 0, false
	}
	for line := range strings.Lines(string(content)) {
		if fields := strings.Fields(line); len(fields) >= 2 && fields[0] == name {
			value, err := strconv.ParseInt(fields[1], 10, 64)
			return value, err == nil
		}
	}
	return 0, false
}

// fileValue reads a file holding one number.
func fileValue(path string) (int64, bool) {
	content, err := os.ReadFile(path)
	if err != nil {
		return 0, false
	}
	value, err := strconv.ParseInt(strings.TrimSpace(string(content)), 10, 64)
	return value, err == nil
}

// decodeMemory estimates, from the file's header alone, how many bytes it takes
// to decode the picture and make its thumbnails.
func decodeMemory(file io.ReadSeeker) (int64, error) {
	config, format, err := image.DecodeConfig(file)
	if err != nil {
		return 0, fmt.Errorf("decode: %w", err)
	}
	pixels := float64(config.Width) * float64(config.Height)
	perPixel := bytesPerPixel(config.ColorModel)
	switch format {
	case "jpeg":
		if perPixel, err = jpegBytesPerPixel(file, config.ColorModel); err != nil {
			return 0, err
		}
	case "png":
		// Grey with a transparent colour is decoded with an alpha channel.
		if config.ColorModel == color.GrayModel || config.ColorModel == color.Gray16Model {
			perPixel *= 4
		}
	case "tiff":
		// The decoder unpacks a strip — which may be all of it — into a buffer it
		// keeps enlarging. (Files called .tiff are ImageMagick's, see isMagickThumbable.)
		perPixel *= 4
	case "webp":
		// Lossless pictures and alpha channels are unpacked by way of a second copy.
		if config.ColorModel != color.YCbCrModel {
			perPixel = 8
		}
	}
	return int64(min(pixels*perPixel+scalingMemory(config.Width, config.Height), math.MaxInt64/2)), nil
}

// bytesPerPixel is what a pixel takes in memory in a colour model.
func bytesPerPixel(model color.Model) float64 {
	if _, isPalette := model.(color.Palette); isPalette {
		return 1
	}
	switch model {
	case color.GrayModel, color.AlphaModel:
		return 1
	case color.Gray16Model, color.Alpha16Model:
		return 2
	case color.YCbCrModel:
		return 3
	case color.RGBAModel, color.NRGBAModel, color.CMYKModel, color.NYCbCrAModel:
		return 4
	}
	return 8
}

// jpegBytesPerPixel is what decoding takes per pixel: the planes, smaller for
// colour than for brightness in most files; a progressive one keeps the numbers
// they are made from, four bytes each, until the end; and one that isn't in
// YCbCr is converted into another copy.
func jpegBytesPerPixel(file io.ReadSeeker, model color.Model) (float64, error) {
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return 0, err
	}
	planes, progressive := 4.0, true // the most there can be, where the header isn't understood
	jpegSegments(file, func(marker byte, segment []byte) bool {
		if marker < 0xC0 || marker > 0xC2 {
			return true
		}
		if sampled, ok := jpegPlanes(segment); ok {
			planes, progressive = sampled, marker == 0xC2
		}
		return false
	})
	perPixel := planes
	if progressive {
		perPixel += 4 * planes
	}
	if model != color.YCbCrModel && model != color.GrayModel {
		perPixel += 4
	}
	return perPixel, nil
}

// jpegPlanes reads a frame header (SOF segment): how many full-size planes its
// components amount to, 3 for 4:4:4 and 1.5 for 4:2:0.
func jpegPlanes(segment []byte) (float64, bool) {
	const fixed = 6 // precision, height, width, number of components
	if len(segment) < fixed || len(segment) < fixed+3*int(segment[5]) {
		return 0, false
	}
	var total, largest int
	for component := range slices.Chunk(segment[fixed:fixed+3*int(segment[5])], 3) {
		samples := int(component[1]>>4) * int(component[1]&15)
		total += samples
		largest = max(largest, samples)
	}
	first := int(segment[fixed+1]>>4) * int(segment[fixed+1]&15)
	if largest == 0 {
		return 0, false
	}
	// Brightness comes first and is the finest; anything else is kept at full size.
	if first != largest {
		return float64(segment[5]), true
	}
	return float64(total) / float64(largest), true
}

// scalingMemory is what making the thumbnails takes on top: the scaler keeps a
// row of the result, 32 bytes a pixel, for every row of the picture — and one
// that is too narrow to be scaled down is copied as it is.
func scalingMemory(width, height int) float64 {
	const scalerBytes = 32
	if scale := thumbsScale(width, height); scale < 1 {
		return float64(width) * scale * float64(height) * scalerBytes
	}
	fitScale := min(1, float64(PreviewMaxDim)/float64(max(width, height, 1)))
	return float64(width) * float64(height) * (4 + fitScale*scalerBytes)
}
