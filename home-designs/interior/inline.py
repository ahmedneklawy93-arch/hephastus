import re,sys,pathlib
here=pathlib.Path(__file__).parent
data=(here/'interior-data.js').read_text().strip()
for f in sys.argv[1:]:
    p=pathlib.Path(f);s=p.read_text()
    s2=re.sub(r'/\*INTERIOR-DATA\*/.*?/\*END-INTERIOR-DATA\*/',lambda m:data,s,flags=re.S)
    p.write_text(s2);print(f,'updated' if s2!=s else 'unchanged')
