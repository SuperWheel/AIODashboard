import os,shutil,re,sys
src='slim';dst='min';shutil.rmtree(dst,ignore_errors=True)
keep=set()
for l in open('trace.txt'):
    l=l.strip().split('?')[0]
    m=re.search(r'/sp/app/(.*)$',l)
    if m: keep.add(m.group(1))
pk=set()
for f in keep:
    m=re.match(r'((?:.*node_modules/)(?:@[^/]+/)?[^/]+)/',f)
    if m: pk.add(m.group(1))
# every manifest + yml so the launcher's dependency graph stays intact
for d,_,fs in os.walk(src):
    for f in fs:
        p=os.path.relpath(os.path.join(d,f),src)
        if f=='package.json' or (f.endswith(('.yml','.yaml')) and '@deepseek-ai' in p and 'i18n' not in f) or p.startswith('drv/') or f=='aio_flock.node': keep.add(p)
        elif os.path.basename(p).upper().startswith(('LICENSE','NOTICE')) and any(p.startswith(x+'/') for x in pk): keep.add(p)
tot=0
for p in keep:
    s=os.path.join(src,p)
    if not os.path.isfile(s): print('missing',p);continue
    os.makedirs(os.path.dirname(os.path.join(dst,p)),exist_ok=True);shutil.copy2(s,os.path.join(dst,p));tot+=os.path.getsize(s)
print('files',len(keep),'MB',tot/1e6,'packages loaded',len(pk))
