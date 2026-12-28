import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/** A `tesseract` in `folder` that answers as Tesseract 5 does: it lists its language data, refuses a language it has no
 * data for, finds no words in ink unless told the picture is one block of text (--psm 6), and otherwise runs `reads`,
 * shell lines that find the picture in $1 and the language in $4. */
export async function tesseractStandIn(folder, data, reads) {
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, "tesseract");
  await writeFile(file, `#!/bin/sh
if [ "$1" = --list-langs ]; then
  printf '%s\\n' 'List of available languages in "/usr/share/tessdata/" (${data.length}):' ${data.join(" ")}
  exit 0
fi
[ "$2 $3" = "stdout -l" ] || exit 1
case " ${data.join(" ")} " in *" $4 "*) ;; *) echo "Tesseract couldn't load any languages!" >&2; exit 1 ;; esac
[ "$5 $6" = "--psm 6" ] || exit 0
${reads}
`);
  await chmod(file, 0o755);
}
