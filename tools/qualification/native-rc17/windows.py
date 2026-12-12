"""Print a verified synthetic PaperForma export using the native Windows print dialog."""
import base64,hashlib,io,json,os,platform,re,subprocess,time
import win32gui
from pathlib import Path
from PIL import ImageGrab
import pymupdf
from fontTools.ttLib import TTFont
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from pywinauto import Desktop
from pywinauto.keyboard import send_keys
from selenium import webdriver

base=Path('native-input').resolve()
out=Path('observed/windows').resolve()
out.mkdir(parents=True,exist_ok=True)
sample=(base/'verified-print.html').resolve()
readhash=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
record={'os':platform.platform(),'sampling':'Headful Firefox; real Windows print and file dialogs; isolated synthetic standalone document from the official PaperForma export.',
        'candidate':json.loads((base/'dist.build-manifest.json').read_text()),
        'workflowSha':os.getenv('GITHUB_SHA'),'runId':os.getenv('GITHUB_RUN_ID'),'htmlSha256':readhash(sample),'steps':[]}
def same_typeface_sfnt(html):
    """Keep glyphs, metrics, style rules and pagination. Change only font container."""
    def decompress(match):
        face=TTFont(io.BytesIO(base64.b64decode(match.group(1))),recalcTimestamp=False)
        face.flavor=None
        buf=io.BytesIO()
        face.save(buf)
        return 'data:font/ttf;base64,'+base64.b64encode(buf.getvalue()).decode()
    html,count=re.subn(r'data:font/woff2;base64,([a-zA-Z0-9+/=]+)',decompress,html)
    if not count:
        raise ValueError('The synthetic export had no embedded WOFF2 font.')
    return re.sub(r'format\(([\x22\x27]?)woff2\1\)',"format('truetype')",html)

def note(name,**detail):
    record['steps'].append({'step':name,**detail})
    (out/'windows-dialog.json').write_text(json.dumps(record,indent=2))
def screenshot(name):
    try: ImageGrab.grab().save(out/(name+'.png'))
    except OSError as e: note('desktop-capture',error=type(e).__name__)
def dialog(pattern):
    limit=time.monotonic()+22
    while time.monotonic()<limit:
        matches=[]
        def inspect(h,unused):
            if win32gui.IsWindowVisible(h) and re.fullmatch(pattern,win32gui.GetWindowText(h)) and win32gui.GetClassName(h)=='#32770':
                matches.append(h)
        roots=[]
        win32gui.EnumWindows(lambda h,_: roots.append(h),None)
        for h in roots:
            inspect(h,None)
            if not matches: win32gui.EnumChildWindows(h,inspect,None)
            if matches:break
        if matches:
            window=Desktop(backend='win32').window(handle=matches[0])
            window.set_focus()
            return window
        time.sleep(.2)
    raise TimeoutError('Visible Windows native dialog unavailable: '+pattern)
def press_dialog_button(window,control_id,expected):
    handle=win32gui.GetDlgItem(window.handle,control_id)
    if not handle or win32gui.GetWindowText(handle).replace('&','')!=expected:
        raise RuntimeError('Unexpected dialog control '+expected)
    control=Desktop(backend='win32').window(handle=handle)
    control.click_input()
driver=None
try:
    printers=subprocess.run(['powershell','-NoProfile','-Command','Get-Printer | Select-Object -ExpandProperty Name'],capture_output=True,text=True,check=True).stdout.splitlines()
    note('installed-printers',names=printers)
    if 'Microsoft Print to PDF' not in printers: raise RuntimeError('Microsoft Print to PDF unavailable')
    subprocess.run(['powershell','-NoProfile','-Command',"(New-Object -ComObject WScript.Network).SetDefaultPrinter('Microsoft Print to PDF')"],check=True)
    results=[]
    control=base/'control-plain.html'
    control.write_text('<!doctype html><meta charset="utf-8"><title>Windows print control</title>'
                       '<p>IGbegin</p><p>Sensitive boundary data stays local.</p>'
                       '<p>EDIT_PHASE_DONE</p><p>IG_END_CONTENT</p>',encoding='utf-8')
    note('plain-html-control',htmlSha256=readhash(control),purpose='Bare HTML with system font, no PaperForma assets or styles')
    # If real driver readback fails, isolate font and compositing effects on copies.
    # The qualification decision always uses the unmodified official export.
    diagnostic_styles={
        'without-isolation': '*{isolation:auto!important}',
        'system-font': '*{font-family:Arial!important}',
        'both-controls': '*{isolation:auto!important;font-family:Arial!important}',
        'same-font-sfnt': None,
    }
    for mode in ['system','firefox','control',*diagnostic_styles]:
        diagnostic=mode in diagnostic_styles
        if diagnostic and all(results):
            continue
        source=control if mode=='control' else sample
        if diagnostic:
            source=base/(mode+'.html')
            html=sample.read_text(encoding='utf-8')
            if mode=='same-font-sfnt':
                html=same_typeface_sfnt(html)
            else:
                style='<style media="print">'+diagnostic_styles[mode]+'</style>'
                html=html.replace('</head>',style+'</head>',1)
            source.write_text(html,encoding='utf-8')
        system_dialog=mode!='firefox'
        options=webdriver.FirefoxOptions()
        options.set_preference('print.prefer_system_dialog',system_dialog)
        options.set_preference('print_printer','Microsoft Print to PDF' if system_dialog else 'Mozilla Save to PDF')
        options.set_preference('print.always_print_silent',False)
        driver=webdriver.Firefox(options=options)
        driver.get(source.as_uri())
        driver.execute_async_script('const done=arguments[0]; document.fonts.ready.then(()=>done(true));')
        assert 'IG_END_CONTENT' in driver.find_element('tag name','body').text
        note(mode+'-visible-document',browser=driver.capabilities['browserVersion'])
        for phase in (['save'] if mode=='control' or diagnostic else ['cancel','save','retry']):
            label=mode+'-'+phase
            driver.execute_script('setTimeout(()=>window.print(),250)')
            if system_dialog:
                system=dialog(r'^Print$')
                note(label+'-dialog',title=system.window_text())
                screenshot(label+'-print')
                press_dialog_button(system,2 if phase=='cancel' else 1,'Cancel' if phase=='cancel' else 'Print')
                if phase=='cancel':system.wait_not('visible',timeout=12)
            else:
                time.sleep(3)
                screenshot(label+'-preview')
                send_keys('{ESC}' if phase=='cancel' else '{ENTER}')
            if phase=='cancel':
                assert not list(out.glob(mode+'-*.pdf'))
                assert 'IG_END_CONTENT' in driver.find_element('tag name','body').text
                note(label+'-preserved-document')
                continue
            save=dialog(r'^(Save Print Output As|Save As|Save a PDF|Save PDF.*)$')
            path=out/(label+'.pdf')
            send_keys('%n');time.sleep(.3);send_keys('^a');send_keys(str(path),with_spaces=True);send_keys('{ENTER}')
            deadline=time.monotonic()+60
            document=None
            while time.monotonic()<deadline:
                if path.exists() and path.stat().st_size>256:
                    try:
                        with path.open('rb') as spool:
                            spool.seek(max(0,path.stat().st_size-2048))
                            if b'%%EOF' not in spool.read():
                                time.sleep(.25);continue
                        document=PdfReader(path)
                        words=''.join(''.join((page.extract_text() or '').split()) for page in document.pages)
                        break
                    except (OSError,ValueError,PdfReadError):pass
                time.sleep(.4)
            if document is None:raise TimeoutError('Spooler did not finish '+label)
            markers=['IGbegin','IG_END_CONTENT','EDIT_PHASE_DONE','Sensitiveboundarydatastayslocal.']
            readback=all(marker in words for marker in markers)
            if mode in ('system','firefox'):results.append(readback)
            with pymupdf.open(path) as physical:
                for page_no,page in enumerate(physical):
                    image=page.get_pixmap(matrix=pymupdf.Matrix(1,1))
                    image.save(out/(label+'-page-'+str(page_no+1)+'.png'))
                structure=[{'characters':len(page.get_text()),'fontObjects':len(page.get_fonts()),'vectorDrawings':len(page.get_drawings()),'images':len(page.get_images())} for page in physical]
            note(label+'-readback',pages=len(document.pages),bytes=path.stat().st_size,sha256=readhash(path),
                 physicalPdf=True,pageStructure=structure,extractableCharacters=len(words),allMarkers=readback,
                 found={marker:marker in words for marker in markers})
        driver.quit();driver=None
    record['pathStatus']={mode:('PASS' if all(item['allMarkers'] for item in record['steps'] if item['step'].startswith(mode+'-') and item['step'].endswith('-readback')) else 'FAIL') for mode in ['system','firefox']}
    assert len(results)==4 and all(results),'At least one native PDF did not preserve the required text.'
    record['status']='PASS'
except Exception as e:
    record['status']='FAIL';note('observed-error',error=type(e).__name__,detail=str(e)[:360])
    try:
        note('desktop-windows',titles=[w.window_text() for w in Desktop(backend='uia').windows()][:22])
    except Exception:pass
    screenshot('diagnostic')
    raise
finally:
    (out/'windows-dialog.json').write_text(json.dumps(record,indent=2))
    if driver:
        try:send_keys('{ESC}');driver.quit()
        except Exception:pass
