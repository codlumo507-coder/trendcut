#!/usr/bin/env python3
"""Build the single-file app: inline style.css and app.js into index.html.

Usage:  python3 build.py
Reads:  index.src.html, style.css, app.js   (same folder)
Writes: index.html                          (what GitHub Pages serves)
"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))

def read(name):
    with open(os.path.join(HERE, name), encoding='utf-8') as f:
        return f.read()

def main():
    html = read('index.src.html')
    css = read('style.css')
    js = read('app.js')
    if '<link rel="stylesheet" href="style.css">' not in html:
        sys.exit('index.src.html is missing the style.css link tag')
    if '<script src="app.js"></script>' not in html:
        sys.exit('index.src.html is missing the app.js script tag')
    out = html.replace('<link rel="stylesheet" href="style.css">', '<style>\n' + css + '\n</style>')
    out = out.replace('<script src="app.js"></script>', '<script>\n' + js + '\n</script>')
    with open(os.path.join(HERE, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(out)
    print('wrote index.html (%d chars)' % len(out))

if __name__ == '__main__':
    main()
