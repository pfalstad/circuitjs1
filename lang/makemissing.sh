#!/bin/sh
echo run getstrings first
for i in csx da de es fi fr it ja kr nb pl pt ru zh zh-tw
do
  python3 findmissing.py ../ts/public/locale/locale_$i.txt > missing_$i.txt
done
