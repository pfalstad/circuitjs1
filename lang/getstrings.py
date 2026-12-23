import os
import re
import sys

# usage: python3 getstrings.py [--where] > all_strings.txt
# --where shows the file:line each string came from (for tuning the filters)
where = "--where" in sys.argv
sources = {}
curloc = None

with open("ignorelist.txt") as stream:
  ignorelist = stream.read().splitlines()

tsdir = "../ts"
# files with no user-visible strings (netlist/schematic exporters, build config)
skipfiles = ["KicadExporter.ts", "KicadSymbols.ts", "SpiceExporter.ts", "vite.config.ts", "playwright.config.ts",
             "vitest.config.ts", "main.ts", "mobile-main.ts", "startup.ts"]
files = sorted(fn for fn in os.listdir(tsdir) + ["mobile/" + fn for fn in os.listdir(tsdir + "/mobile")]
               if fn.endswith(".ts") and not fn.endswith(".test.ts") and not fn.endswith(".d.ts")
               and fn not in skipfiles)

class Output(list):
  def append(self, str):
    if curloc and str not in sources:
      sources[str] = curloc
    list.append(self, str)

output = Output()

def checkString(bstr, str, astr, line):
  if re.search(r"\+ *$", bstr):
    return
  if re.search("<svg", str):
    return
  if re.search("</svg>", str):
    return
  if re.search(r"^ *\+", astr):
    return
  if re.search("Elm$", str):
    return
  if re.search("ClassName", str):
    return
  if re.search("com.lushprojects", str):
    return
  if re.search("perfmon.startContext", bstr):
    return
  if re.search("^#[0-9a-fA-F][0-9a-fA-F]", str):
    return
  if re.search("^###", str):
    return
  if re.search("CustomCompositeElm", str):
    return
  if re.search("circuitjs-", str):
    return
  # menu ids for subcircuit models, e.g. "SubcircuitElm:~TL431"
  if str.startswith("SubcircuitElm:"):
    return
  if ".html" in str:
    return
  if re.search('item *===? *$', bstr):
    return
  if re.search('menu *===? *$', bstr):
    return
  if re.search('cmd *===? *$', bstr):
    return
  if re.search(r'\bcase *$', bstr):
    return
  if not re.search('[a-zA-Z]', str):
    return
  # command ids like "edit:selectAll", paths, css values/selectors
  if re.search(r'^[a-zA-Z0-9_]+:[a-zA-Z0-9_:]+$', str):
    return
  if re.search(r'^\.{0,2}/', str) or str.startswith('--') or re.search(r'^-?[0-9.]+(px|em|rem|%|s|ms)$', str):
    return
  # comparisons against ids
  # xml/html markup, mime types, css selectors, method names, model key prefixes
  if str.startswith('</') or (str.startswith('<') and '="' in str):
    return
  if re.search(r'^[a-z]+/[a-z0-9.+*-]+$', str):
    return
  if re.search(r'^[a-z]+[A-Z][a-zA-Z0-9]*$', str):
    return
  if re.search(r'\.(js|png|svg|txt)$', str) or str.startswith('http') or str.startswith('default-'):
    return
  if re.search(r'^[a-z][a-z0-9]*:$', str):
    return
  if re.search(r'^[a-z.]+(, *[a-z.]+)+', str) or re.search(r'^[a-z]+\.[a-z-]+[ .>]', str):
    return
  if re.search(r'[=!]==? *$', bstr) or re.search(r'^ *[=!]==?', astr):
    return
  if re.search(r'\bfrom *$', bstr):
    return
  if str in ignorelist:
    return
  if str.startswith('~'):
    return
  if str.startswith('#.#'):
    return
  output.append(str)

breaklist = ["MyCommand", "qp.get", "EventListener", "MouseEvent", "DependentName", "//", "new Pin", "replace",
        "replaceAll", "setStrokeStyle", "setFillStyle", "setWidth", "setHeight", "StyleName", "getUnitText", "parseDoubleAttr", "parseIntAttr",
        "setAttribute", "menuPerformed", 'skip(', "console", "createElement", "langString", "versionString", "setFont", "getXmlDumpType", "addDefaultModel",
        "getOptionFromStorage", "setOptionInStorage", "DateTimeFormat", "meta.setContent", "downloadCSV", "tagName",
        "setTextBaseline", "setColor", "setTextAlign", "ClassName", "xml", "XML", "stor.getItem", "stor.setItem", "setProperty", "setId",
        # typescript/DOM specific
        "import ", "import(", "position =", "display =", "whiteSpace =", "boxSizing =", "touchAction =", "userSelect =",
        "cursor =", ".rel =", ".target =", "accept =", "querySelectorAll", "closest(", "ModelScope", "callJsFunction", "registerJsMethod", "matchMedia", "qp.", ".id =", ".key ===", ".key ==", "export * from", "require(", "querySelector", "getElementById", "getElementsBy", "classList", "className", ".style.",
        "style.cssText", "cssText", "typeof", "instanceof", "localStorage", "sessionStorage", "getItem", "setItem", "removeItem",
        "getAttribute", "hasAttribute", "removeAttribute", "dataset", "postMessage", "fetch(", "throw ", "new Error(", "fillStyle",
        "strokeStyle", "font =", "textAlign", "textBaseline", "lineCap", "lineJoin", "globalCompositeOperation", "type =", ".type ="]

LIT = r'(?:"[^"]*"|\'[^\']*\')'

# matches a string literal in single quotes, double quotes, or backticks
strpat = re.compile(r'"((?:[^"\\]|\\.)*)"|\'((?:[^\'\\]|\\.)*)\'|`((?:[^`\\]|\\.)*)`')

for fn in files:
  with open(tsdir + "/" + fn) as stream:
    content = stream.read().splitlines()
  for lineno, line in enumerate(content, 1):
    curloc = fn + ":" + repr(lineno)
    # skip comment lines
    if re.match(r'\s*(//|/?\*)', line):
      continue

    # remove ids: first arg of these calls is an id/icon name, not a label
    line = re.sub(r'(RadioButton|menuItemWithShortcut|createIconButton|iconHtml|shortcutHtml|makeRadio)\s*\(\s*' + LIT + r'\s*,\s*', r'\1(', line)
    # second arg of these calls is an id
    line = re.sub(r'(addPlain|ScopeCheckBox)\s*\(\s*(' + LIT + r')\s*,\s*' + LIT, r'\1(\2', line)
    # trailing menu/command ids, as in addCommand(label, "file", "saveas")
    line = re.sub(r',\s*["\'][a-z]+["\']\s*,\s*["\'][a-zA-Z0-9_]+["\']\s*\)', ')', line)

    # explicit translation calls are always included, wherever they are in the line
    for m in re.finditer(r'\b(?:LS|LSF|setError)\s*\(\s*(' + LIT + r')\s*[,)]', line):
      str = m.group(1)[1:-1]
      if "\\" not in str and re.search('[a-zA-Z]', str) and str not in ignorelist:
        output.append(str)

    # mobile/ always translates explicitly, except for this list in Palette.ts
    if fn.startswith("mobile/"):
      m = re.match(r'\s*\["\w+Elm", "([^"]*)"', line)
      if m and m.group(1) not in ignorelist:
        output.append(m.group(1))
      continue

    # command palette entries: only the label (2nd arg) and category (3rd arg) are shown
    if re.search(r"CommandPaletteRegistry\.add\w*\(", line):
      lits = [m.group(1) if m.group(1) is not None else m.group(2) for m in strpat.finditer(line)
              if m.group(3) is None]
      for str in lits[1:3]:
        if re.search('[a-zA-Z]', str) and str not in ignorelist:
          output.append(str)
      continue

    for m in strpat.finditer(line):
      bstr = line[0:m.start()]
      astr = line[m.end():]
      if m.group(3) is not None:
        str = m.group(3)
        if "${" in str:
          continue
      else:
        str = m.group(1) if m.group(1) is not None else m.group(2)
      if "\\" in str:
        break

      # explicit translation calls are always included
      if re.search(r'\b(LS|LSF|LSHTML|setError)\s*\(\s*$', bstr):
        if re.search('[a-zA-Z]', str) and str not in ignorelist:
          output.append(str)
        continue

      if any(ele in bstr for ele in breaklist):
        break
      checkString(bstr, str, astr, line)

      if "getClassCheckItem" in bstr:
        break

curloc = None
with open(tsdir + "/public/setuplist.txt") as stream:
  content = stream.read().splitlines()
  for line in content:
    if line.startswith("+"):
      output.append(line[1:])
    elif line and not line.startswith("#") and not line.startswith("-") and " " in line:
      ix = line.index(" ")
      output.append(line[ix+1:])


circdir = tsdir + "/public/circuits"
for root, dirs, fns in os.walk(circdir):
  for fn in fns:
    if not fn.endswith(".txt"):
      continue
    with open(os.path.join(root, fn)) as stream:
      content = stream.read().splitlines()
    for line in content:
      if line.startswith("x "):
        line2 = re.sub("^x ([-0-9]+ )*", "", line)
        line2 = re.sub("\\\\s", " ", line2)
        if not re.search('[a-zA-Z]', line2):
          continue
        if len(line2) > 2 and not line2 in ignorelist:
          output.append(line2)

for str in sorted(set(output)):
  if len(str) > 2:
    if where:
      print('"' + str + '"', sources.get(str, ""))
    else:
      print('"' + str + '"')
