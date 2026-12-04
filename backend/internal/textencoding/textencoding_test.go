package textencoding

import (
	"errors"
	"strings"
	"testing"
)

func decode(t *testing.T, data, name string) Text {
	t.Helper()
	text, err := Decode([]byte(data), name)
	if err != nil {
		t.Fatalf("Decode(%q, %q): %v", data, name, err)
	}
	return text
}

func TestDecodeTellsTheEncoding(t *testing.T) {
	for name, want := range map[string]struct {
		data string
		text Text
	}{
		"plain":                       {"realmlist", Text{"realmlist", "utf-8", true}},
		"empty":                       {"", Text{"", "utf-8", true}},
		"UTF-8":                       {"André, ľahký €", Text{"André, ľahký €", "utf-8", true}},
		"UTF-8 with a mark":           {"\xEF\xBB\xBFAndré", Text{"André", "utf-8-bom", true}},
		"UTF-16 LE":                   {"\xFF\xFEA\x00\xE9\x00", Text{"Aé", "utf-16le-bom", true}},
		"UTF-16 BE":                   {"\xFE\xFF\x00A\x00\xE9", Text{"Aé", "utf-16be-bom", true}},
		"UTF-16 cut short":            {"\xFF\xFEA\x00\xE9", Text{"A�", "utf-16le-bom", false}},
		"Western European":            {"Andr\xE9 Mu\xF1oz, 5 \x80", Text{"André Muñoz, 5 €", "windows-1252", true}},
		"Western European, fractions": {"\xBE cup, 5 m\xB3, \xBFqu\xE9?", Text{"¾ cup, 5 m³, ¿qué?", "windows-1252", true}},
		"Slovak":                      {"ve\xBEmi \xE8asto", Text{"veľmi často", "windows-1250", true}},
		"Slovak, at a word's end":     {"robi\x9D", Text{"robiť", "windows-1250", true}},
		"Polish":                      {"by\xB3o", Text{"było", "windows-1250", true}},
		"UTF-8 with a broken byte":    {"é é é \xFF", Text{"é é é �", "utf-8", false}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := decode(t, want.data, ""); got != want.text {
				t.Errorf("got %+v, want %+v", got, want.text)
			}
		})
	}
}

func TestIsText(t *testing.T) {
	for data, want := range map[string]bool{
		"":                         true,
		"set realmlist example":    true,
		"a\tb\r\n\x0C\x1A":         true,
		"\x1B[31merror\x1B[0m":     true,
		"Andr\xE9, ve\xBEmi":       true,
		"é é é \xFF":               true,
		"\xFF\xFEA\x00\xE9\x00":    true,
		"\xFF\xFEA\x00\xE9":        false,
		"\xFF\xFEA\x00\x00\x00":    false,
		"\x7FELF\x02\x01":          false,
		"MZ\x90\x00\x03":           false,
		"text, then\x00\x00 zeros": false,
		"\x89PNG\r\n\x1A\n\x00":    false,
		"\x01\x02":                 false,
	} {
		if got := IsText([]byte(data)); got != want {
			t.Errorf("IsText(%q) = %v", data, got)
		}
	}
}

func TestDecodeAsAskedFor(t *testing.T) {
	for _, want := range []struct {
		data, name string
		text       Text
	}{
		{"\xE8asto", "windows-1250", Text{"často", "windows-1250", true}},
		{"\xE8asto", "windows-1252", Text{"èasto", "windows-1252", true}},
		{"\xE8asto", "utf-8", Text{"�asto", "utf-8", false}},
		{"\xC9\xCD", "ibm437", Text{"╔═", "ibm437", true}},
		{"\x93\xFA\x96\x7B", "shift_jis", Text{"日本", "shift_jis", true}},
		// Whether there is a mark is up to the file, not to what was asked for.
		{"\xEF\xBB\xBFa", "utf-8", Text{"a", "utf-8-bom", true}},
		{"a", "utf-8-bom", Text{"a", "utf-8", true}},
		{"a\x00", "utf-16le", Text{"a", "utf-16le", true}},
	} {
		if got := decode(t, want.data, want.name); got != want.text {
			t.Errorf("Decode(%q, %q) = %+v, want %+v", want.data, want.name, got, want.text)
		}
	}
	if _, err := Decode([]byte("a"), "klingon"); !errors.Is(err, ErrUnknown) {
		t.Errorf("unknown encoding: %v", err)
	}
}

// Whatever is in a file: what Decode calls exact, Encode turns back into the same bytes.
func TestExactTextsKeepEveryByte(t *testing.T) {
	var everyByte strings.Builder
	for char := range 256 {
		everyByte.WriteByte(byte(char))
	}
	samples := []string{everyByte.String(), "plain text\r\n", "Andr\xE9", "\xEF\xBB\xBF\xEF\xBB\xBFtwo marks", "\xFF\xFEa\x00\x00\xD8", "\x93\xFA\x96\x7B"}
	for name := range codecs {
		exact := 0
		for _, sample := range samples {
			text := decode(t, sample, name)
			if !text.Exact {
				continue
			}
			exact++
			again, err := Encode(text.Content, text.Encoding)
			if err != nil || string(again) != sample {
				t.Errorf("%s: %q came back as %q (%v)", name, sample, again, err)
			}
		}
		if exact == 0 {
			t.Errorf("%s reads none of the samples exactly", name)
		}
	}
	// What isn't recognised as anything else is always one of these.
	for _, name := range []string{westernEuropean, centralEuropean} {
		if !decode(t, everyByte.String(), name).Exact {
			t.Errorf("%s doesn't have all bytes", name)
		}
	}
}

func TestEncode(t *testing.T) {
	for _, want := range []struct{ content, name, data string }{
		{"André €", "utf-8", "André €"},
		{"é", "utf-8-bom", "\xEF\xBB\xBFé"},
		{"é", "utf-16le-bom", "\xFF\xFE\xE9\x00"},
		{"é", "utf-16be", "\x00\xE9"},
		{"často", "windows-1250", "\xE8asto"},
	} {
		got, err := Encode(want.content, want.name)
		if err != nil || string(got) != want.data {
			t.Errorf("Encode(%q, %q) = %q, %v; want %q", want.content, want.name, got, err, want.data)
		}
	}
}

func TestEncodeLeavesNothingOut(t *testing.T) {
	_, err := Encode("André, často, 日本", "windows-1252")
	var unsupported UnsupportedError
	if !errors.As(err, &unsupported) || unsupported.Char != 'č' {
		t.Errorf("got %v, want the č to be named", err)
	}
	for _, name := range []string{"", "klingon", "windows-1252-bom"} {
		if _, err := Encode("a", name); !errors.Is(err, ErrUnknown) {
			t.Errorf("Encode to %q: %v", name, err)
		}
	}
}
