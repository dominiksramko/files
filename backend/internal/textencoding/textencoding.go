// Package textencoding reads and writes text files that aren't UTF-8: most of the
// old ones, and what Windows programs still write. The app only knows text; here
// it is turned into it, and back into the same bytes.
package textencoding

import (
	"bytes"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/charmap"
	"golang.org/x/text/encoding/japanese"
	"golang.org/x/text/encoding/korean"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/encoding/unicode"
)

const (
	UTF8            = "utf-8"
	utf16LE         = "utf-16le"
	utf16BE         = "utf-16be"
	westernEuropean = "windows-1252"
	centralEuropean = "windows-1250"
	// A Unicode encoding whose file starts with a byte order mark: "utf-8-bom".
	withBOM = "-bom"
)

// What a file can be read and written as. The app lists them by name
// (TEXT_ENCODINGS in frontend/src/utils/textEncoding.ts).
var codecs = map[string]codec{
	UTF8:            manyByte{unicode.UTF8},
	utf16LE:         manyByte{unicode.UTF16(unicode.LittleEndian, unicode.IgnoreBOM)},
	utf16BE:         manyByte{unicode.UTF16(unicode.BigEndian, unicode.IgnoreBOM)},
	westernEuropean: singleByte{charmap.Windows1252},
	centralEuropean: singleByte{charmap.Windows1250},
	"iso-8859-2":    singleByte{charmap.ISO8859_2},
	"windows-1251":  singleByte{charmap.Windows1251},
	"koi8-r":        singleByte{charmap.KOI8R},
	"windows-1253":  singleByte{charmap.Windows1253},
	"windows-1254":  singleByte{charmap.Windows1254},
	"windows-1255":  singleByte{charmap.Windows1255},
	"windows-1256":  singleByte{charmap.Windows1256},
	"windows-1257":  singleByte{charmap.Windows1257},
	"windows-874":   singleByte{charmap.Windows874},
	"shift_jis":     manyByte{japanese.ShiftJIS},
	"euc-jp":        manyByte{japanese.EUCJP},
	"gb18030":       manyByte{simplifiedchinese.GB18030},
	"big5":          manyByte{traditionalchinese.Big5},
	"euc-kr":        manyByte{korean.EUCKR},
	"ibm437":        singleByte{charmap.CodePage437},
	"ibm852":        singleByte{charmap.CodePage852},
	"ibm866":        singleByte{charmap.CodePage866},
}

// A codec turns bytes that mean nothing to it into U+FFFD, and says when it has no
// place for a character.
type codec interface {
	decode(data []byte) (string, error)
	encode(content string) ([]byte, bool)
}

type manyByte struct{ encoding.Encoding }

func (known manyByte) decode(data []byte) (string, error) {
	decoded, err := known.NewDecoder().Bytes(data)
	return string(decoded), err
}

func (known manyByte) encode(content string) ([]byte, bool) {
	encoded, err := known.NewEncoder().Bytes([]byte(content))
	return encoded, err == nil
}

// singleByte reads the few bytes Windows' encodings leave empty (0x81 in the Western
// one) as the control characters of that number, as browsers do: so they are kept.
type singleByte struct{ *charmap.Charmap }

func isSpareControl(char rune) bool { return char >= 0x80 && char <= 0x9F }

func (known singleByte) decode(data []byte) (string, error) {
	var content strings.Builder
	content.Grow(len(data))
	for _, char := range data {
		decoded := known.DecodeByte(char)
		if decoded == utf8.RuneError && isSpareControl(rune(char)) {
			decoded = rune(char)
		}
		content.WriteRune(decoded)
	}
	return content.String(), nil
}

func (known singleByte) encode(content string) ([]byte, bool) {
	data := make([]byte, 0, len(content))
	for _, char := range content {
		encoded, ok := known.EncodeRune(char)
		if !ok && isSpareControl(char) && known.DecodeByte(byte(char)) == utf8.RuneError {
			encoded, ok = byte(char), true
		}
		if !ok {
			return nil, false
		}
		data = append(data, encoded)
	}
	return data, true
}

var byteOrderMarks = map[string]string{
	UTF8:    "\xEF\xBB\xBF",
	utf16LE: "\xFF\xFE",
	utf16BE: "\xFE\xFF",
}

var ErrUnknown = errors.New("unknown encoding")

// UnsupportedError: a text has a character its encoding has no place for.
type UnsupportedError struct{ Char rune }

func (err UnsupportedError) Error() string {
	return fmt.Sprintf("“%c” can't be saved in this encoding. Choose another one, such as UTF-8.", err.Char)
}

// Text is a file's content as it was read.
type Text struct {
	Content string
	// What it was read as: with "-bom" when it starts with a byte order mark, which
	// isn't part of the content.
	Encoding string
	// Whether Encode makes the same bytes of it again. If not, some of them mean
	// nothing in this encoding, and saving it would lose those.
	Exact bool
}

// Decode reads data in the encoding called name; with an empty name, in the one it
// seems to be in.
func Decode(data []byte, name string) (Text, error) {
	if name == "" {
		name = detect(data)
	}
	base := strings.TrimSuffix(name, withBOM)
	known, ok := codecs[base]
	if !ok {
		return Text{}, ErrUnknown
	}
	used := base
	if mark := byteOrderMarks[base]; mark != "" && bytes.HasPrefix(data, []byte(mark)) {
		used += withBOM
		data = data[len(mark):]
	}
	content, err := known.decode(data)
	if err != nil {
		return Text{}, err
	}
	again, ok := known.encode(content)
	return Text{Content: content, Encoding: used, Exact: ok && bytes.Equal(again, data)}, nil
}

// IsText tells a text from any other file (a program, a picture). Those have control
// characters, most of all zeros; a text has none but those for spacing, the bell, the
// old end-of-file mark and the escape that starts a colour in a log.
func IsText(data []byte) bool {
	text, err := Decode(data, "")
	if err != nil || !text.Exact && !strings.HasPrefix(text.Encoding, UTF8) {
		return false // the latter only starts like UTF-16
	}
	return !strings.ContainsFunc(text.Content, func(char rune) bool {
		return char < 0x07 || char > 0x0D && char < 0x20 && char != 0x1A && char != 0x1B || char == 0x7F
	})
}

// Encode writes content in the encoding called name. It never leaves anything out:
// what the encoding has no place for is an UnsupportedError.
func Encode(content, name string) ([]byte, error) {
	base, marked := strings.CutSuffix(name, withBOM)
	known, ok := codecs[base]
	mark := byteOrderMarks[base]
	if !ok || (marked && mark == "") {
		return nil, ErrUnknown
	}
	encoded, ok := encodeExactly(content, known)
	if !ok {
		return nil, UnsupportedError{Char: firstUnsupported(content, known)}
	}
	if marked {
		encoded = append([]byte(mark), encoded...)
	}
	return encoded, nil
}

// encodeExactly: false when reading it again wouldn't give the same text.
func encodeExactly(content string, known codec) ([]byte, bool) {
	encoded, ok := known.encode(content)
	if !ok {
		return nil, false
	}
	again, err := known.decode(encoded)
	return encoded, err == nil && again == content
}

func firstUnsupported(content string, known codec) rune {
	supported := map[rune]bool{}
	for _, char := range content {
		if supported[char] {
			continue
		}
		if _, ok := encodeExactly(string(char), known); !ok {
			return char
		}
		supported[char] = true
	}
	return utf8.RuneError
}

// detect tells what data seems to be written in. A byte order mark says so, and text
// in another encoding is practically never valid UTF-8 by chance. What is left can't
// be told for certain, as any bytes are some text in each of them: it's taken for the
// most common one, Windows' for Western Europe — every byte of which is a character,
// so that it can be saved again whatever it really was.
func detect(data []byte) string {
	for name, mark := range byteOrderMarks {
		if bytes.HasPrefix(data, []byte(mark)) {
			return name + withBOM
		}
	}
	switch {
	case mostlyUTF8(data):
		return UTF8
	case looksCentralEuropean(data):
		return centralEuropean
	default:
		return westernEuropean
	}
}

// mostlyUTF8 is true of valid UTF-8, and of a file with a few broken bytes in it, such
// as a log that something else wrote into.
func mostlyUTF8(data []byte) bool {
	valid, broken := 0, 0
	for len(data) > 0 {
		char, size := utf8.DecodeRune(data)
		if char == utf8.RuneError && size == 1 {
			broken++
		} else if size > 1 {
			valid++
		}
		data = data[size:]
	}
	return broken == 0 || valid > broken
}

// looksCentralEuropean: Windows' encoding for Central Europe has letters (ť ľ ł ą ż ź)
// where the Western one has nothing, or a sign that never stands inside a word (¾ ³ ¹ ¿ ¼).
func looksCentralEuropean(data []byte) bool {
	isLetter := func(char byte) bool {
		return char|0x20 >= 'a' && char|0x20 <= 'z' ||
			char >= 0xC0 && char != 0xD7 && char != 0xF7 || // all letters but × and ÷
			bytes.IndexByte([]byte{0x8A, 0x8E, 0x9A, 0x9E}, char) >= 0 // Š Ž š ž
	}
	for index, char := range data {
		switch char {
		case 0x8D, 0x9D: // Ť ť
			return true
		case 0x9F, 0xB3, 0xB9, 0xBC, 0xBE, 0xBF: // ź ł ą Ľ ľ ż
			if index > 0 && index < len(data)-1 && isLetter(data[index-1]) && isLetter(data[index+1]) {
				return true
			}
		}
	}
	return false
}
