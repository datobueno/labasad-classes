import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

// Source-only adaptation of the pinned upstream revision. Never patch built JS/CSS.
export function patchZotero(root) {
  const sources = new Map();
  function edit(file, before, after) {
    const source = sources.get(file) ?? execFileSync('git', ['show', `HEAD:${file}`], { cwd: root, encoding: 'utf8' });
    if (source.split(before).length !== 2) throw Error(`Upstream hook changed: ${file}: ${before.slice(0, 60)}`);
    sources.set(file, source.replace(before, after));
  }
  edit('webpack.config.js', "filename: '[name].js',\n\t\t\tlibraryTarget: 'umd',\n\t\t\tpublicPath: '',", "filename: '[name].js',\n\t\t\tlibraryTarget: 'umd',\n\t\t\tpublicPath: build === 'web' ? 'zotero-engine/' : '',");
  edit('src/common/reader.js', 'this._onSaveAnnotations = options.onSaveAnnotations;', `this._hostOptions = options;
        if (options.hosted) document.documentElement.dataset.goodpointHosted = '';
        this._onSaveAnnotations = options.onSaveAnnotations;`);
  edit('src/common/reader.js', "readOnly: options.readOnly !== undefined ? options.readOnly : false,", "hosted: !!options.hosted,\n            readOnly: options.readOnly !== undefined ? options.readOnly : false,");
  edit('src/common/reader.js', 'let onSetSelectionPopup = (selectionPopup) => {', `let onSetSelectionPopup = (selectionPopup) => {
            if (primary && this._hostOptions.hosted) {
                const packet = selectionPopup ? view.hostSelection() : null;
                this._hostOptions.onHostSelection?.(packet ? { ...packet, rect: selectionPopup.rect } : null);
            }`);
  edit('src/common/reader.js', 'this.setSelectedAnnotations(ids, true, triggeringEvent);', 'this.setSelectedAnnotations(ids, true, triggeringEvent);\n            this._hostOptions.onHostSelectAnnotations?.(ids);');
  edit('src/common/reader.js', '\tsetTool(params) {', "\tsetTool(params) {\n        if (this._hostOptions.hosted && params.type && !['pointer', 'hand'].includes(params.type)) return;");
  edit('src/common/reader.js', 'let onAddAnnotation = (annotation, select) => {', "let onAddAnnotation = (annotation, select) => {\n            if (this._hostOptions.hosted && annotation.type !== 'highlight') return null;");
  edit('src/common/reader.js', '\ttoggleHorizontalSplit(enable) {', '\ttoggleHorizontalSplit(enable) {\n        if (this._hostOptions.hosted) return;');
  edit('src/common/reader.js', '\ttoggleVerticalSplit(enable) {', '\ttoggleVerticalSplit(enable) {\n        if (this._hostOptions.hosted) return;');
  for (const key of ['reader-split-horizontally', 'reader-split-vertically']) {
    edit('src/common/context-menu.js', `label: reader._getString('${key}'),`, `label: reader._getString('${key}'),\n                    disabled: reader._hostOptions.hosted,`);
  }
  edit('src/common/reader.js', 'view.initializedPromise.then((initialized) => {', `view.initializedPromise.then((initialized) => {
                this._resolveInitializedPromise?.(initialized);
                this._resolveInitializedPromise = null;`);
  edit('src/common/reader.js', '\tzoomIn() {', `    async hostPageChars(pageIndex) { return this._primaryView.hostPageChars(pageIndex); }
    hostAnnotation(segments) { return this._primaryView.hostAnnotation(segments); }
    hostReadingPageChars(pageIndex) { return this._primarySDTView.hostPageChars(pageIndex); }
    hostLocateReadingRange(segment) { return this._primarySDTView.hostLocateRange(segment); }
    async hostLocatePosition(position) {
        if (this._primarySDTView) {
            if (!this._primarySDTView.toDisplayedRange(position)) throw new Error('Position unavailable in reading mode');
            this._primarySDTView.navigate({ position });
            this._primarySDTView.setSpotlight('Navigation', position, null);
        } else await this._primaryView.hostLocatePosition(position);
    }
    hostClearLocation() { this._primaryView.hostClearLocation(); this._primarySDTView?.setSpotlight('Navigation', null); }
    hostClearSelection() { this._activePrimaryView.clearSelection(); this.focusView(); }
    hostSelection() { return this._activePrimaryView.hostSelection(); }
    async hostSetReadingMode(enabled) {
        const location = !enabled ? this._activePrimaryView.getCurrentPosition() : null;
        await this._setReadingMode(true, enabled);
        await this._activePrimaryView.initializedPromise;
        if (location && Number.isInteger(location.pageIndex)) await this._primaryView.navigate({ pageIndex: location.pageIndex });
        this.focusView();
    }
    hostSelectionRect(rect) { const frame = this._activePrimaryView._iframe.getBoundingClientRect(); return rect.map((n, i) => n + (i % 2 ? frame.top : frame.left)); }
    async hostPositionSelection(position) { return this._primaryView.hostPositionSelection(position); }

\tzoomIn() {`);
  edit('src/dom/sdt/sdt-view.ts', '\toverride getSelectionPosition(): SDTPosition | null {', `
    private _hostPageTextNodes(pageIndex: number): Text[] {
        const span = getPageBlockSpan(this._structure, pageIndex);
        if (!span) return [];
        return [...getVisibleTextNodes(this._iframeDocument.body)].filter(node => {
            const block = closestElement(node)?.closest('[data-ref-path]');
            const index = Number(block?.getAttribute('data-ref-path')?.split('.')[0]);
            return Number.isInteger(index) && index >= span.startIndex && index < span.endIndexExclusive;
        });
    }
    hostPageChars(pageIndex: number) {
        return this._hostPageTextNodes(pageIndex).flatMap(node => node.data.split(''));
    }
    hostLocateRange(segment: { pageIndex: number; start: number; end: number }) {
        const nodes = this._hostPageTextNodes(segment.pageIndex);
        const range = this._iframeDocument.createRange();
        let offset = 0, started = false, ended = false;
        for (const node of nodes) {
            const next = offset + node.length;
            if (!started && segment.start >= offset && segment.start < next) {
                range.setStart(node, segment.start - offset); started = true;
            }
            if (started && segment.end > offset && segment.end <= next) {
                range.setEnd(node, segment.end - offset); ended = true; break;
            }
            offset = next;
        }
        const position = started && ended ? this._rangeToSDTPosition(range) : null;
        if (!position) throw new Error('Reading location unavailable');
        this.navigate({ position });
        this.setSpotlight('Navigation' as any, position as any, null);
    }
    hostSelection() {
        const annotation = this._getAnnotationFromTextSelection('highlight', '#fff09b');
        return annotation ? { annotation } : null;
    }

\toverride getSelectionPosition(): SDTPosition | null {`);
  edit('src/pdf/pdf-view.js', '\t_setSelectionRanges(selectionRanges) {', `    async hostPageChars(pageIndex) {
        const page = await this._documentData.ensurePage(pageIndex);
        return page.chars.map(char => char.c);
    }
    hostSelection() {
        const ranges = this._selectionRanges.filter(range => !range.collapsed).sort((a,b) => a.position.pageIndex-b.position.pageIndex);
        if (!ranges.length) return null;
        return {
            segments: ranges.map(range => ({
                pageIndex: range.position.pageIndex,
                chars: this._pdfPages[range.position.pageIndex].chars.map(char => char.c),
                start: Math.min(range.anchorOffset, range.headOffset),
                end: Math.max(range.anchorOffset, range.headOffset),
            })),
            annotation: this._getAnnotationFromSelectionRanges(ranges, 'highlight', '#fff09b'),
            rect: this.getClientRectForPopup(ranges[0].position),
        };
    }
    hostAnnotation(segments) {
        const ranges = segments.flatMap(segment => getSelectionRanges(this._pdfPages,
            {pageIndex:segment.pageIndex, offset:segment.start},
            {pageIndex:segment.pageIndex, offset:segment.end}, {applyFlow:false}));
        if (!ranges.length) return null;
        return this._getAnnotationFromSelectionRanges(ranges, 'highlight', '#fff09b');
    }
    async hostPositionSelection(position) {
        await this.hostPageChars(position.pageIndex);
        if (position.nextPageRects) await this.hostPageChars(position.pageIndex + 1);
        return getSelectionRangesByPosition(this._pdfPages, position, {applyFlow:false}).map(range => ({
            pageIndex: range.position.pageIndex, chars: this._pdfPages[range.position.pageIndex].chars.map(char => char.c),
            start: Math.min(range.anchorOffset,range.headOffset), end: Math.max(range.anchorOffset,range.headOffset),
        }));
    }

\t_setSelectionRanges(selectionRanges) {`);
  // Entity location is a transient view overlay, never an annotation or selection.
  edit('src/pdf/pdf-view.js', '\t_highlightPosition(position) {', `    async hostLocatePosition(position) {
        const generation = this._hostLocationGeneration = (this._hostLocationGeneration || 0) + 1;
        this._hostLocation = position;
        await this.navigate({ position });
        if (generation === this._hostLocationGeneration) {
            this._highlightedPosition = this._hostLocation;
            this._render();
        } else {
            this._highlightedPosition = this._hostLocation || null;
            this._render();
        }
    }
    hostClearLocation() {
        this._hostLocationGeneration = (this._hostLocationGeneration || 0) + 1;
        this._hostLocation = null;
        this._highlightedPosition = null;
        this._render();
    }
\t_highlightPosition(position) {`);
  edit('src/pdf/pdf-view.js', '\t\tthis._highlightedPosition = position;\n\t\tthis._render();\n\t\tsetTimeout(() => {\n\t\t\tthis._highlightedPosition = null;\n\t\t\tthis._render();\n\t\t}, 2000);', `        this._highlightedPosition = position;
        this._render();
        const generation = this._hostLocationGeneration;
        setTimeout(() => {
            if (generation !== this._hostLocationGeneration) return;
            this._highlightedPosition = this._hostLocation || null;
            this._render();
        }, 2000);`);
  edit('src/pdf/pdf-view.js', '\t\tthis._highlightedPosition = null;\n\n\t\t// Clear textLayer selection', '\t\tthis._highlightedPosition = this._hostLocation || null;\n\n\t\t// Clear textLayer selection');
  edit('src/pdf/pdf-view.js', "this._iframe.src = 'pdf/web/viewer.html';", "this._iframe.src = document.documentElement.hasAttribute('data-goodpoint-hosted') ? 'zotero-engine/pdf/web/viewer.html' : 'pdf/web/viewer.html';");
  edit('src/pdf/pdf-view.js', "_handleContextMenu(event) {\n\t\tif (this._options.platform === 'web') {", "_handleContextMenu(event) {\n\t\tif (this._options.platform === 'web' && !document.documentElement.hasAttribute('data-goodpoint-hosted')) {");
  edit('src/pdf/pdf-view.js', "if (this._options.platform !== 'web' && event.button === 2) {", "if ((this._options.platform !== 'web' || document.documentElement.hasAttribute('data-goodpoint-hosted')) && event.button === 2) {");
  edit('src/common/context-menu.js', "&& annotations.some(x => x.type === 'highlight')", "&& !reader._hostOptions.hosted\n                && annotations.some(x => x.type === 'highlight')");
  edit('src/common/components/reader-ui.js', "{state[name + 'ViewSelectionPopup'] && !state.readOnly &&", "{state[name + 'ViewSelectionPopup'] && !state.readOnly && !state.hosted &&");
  edit('src/common/components/reader-ui.js', "{state[name + 'ViewAnnotationPopup']\n", "{!state.hosted && state[name + 'ViewAnnotationPopup']\n");
  edit('src/common/components/reader-ui.js', '<Toolbar\n', '{!state.hosted && <Toolbar\n');
  // Close the conditional around the Toolbar, using the following component as an anchor.
  const uiPath = resolve(root, 'src/common/components/reader-ui.js');
  let ui = sources.get('src/common/components/reader-ui.js');
  if (!ui.includes('/* goodpoint-toolbar */')) {
    const start = ui.indexOf('{!state.hosted && <Toolbar');
    const end = ui.indexOf('/>', start);
    if (start < 0 || end < 0) throw Error('Toolbar adaptation failed');
    ui = ui.slice(0, end) + '/>} {/* goodpoint-toolbar */}' + ui.slice(end + 2);
    sources.set('src/common/components/reader-ui.js', ui);
  }
  edit('src/common/stylesheets/main.scss', '@import "components/other";', `@import "components/other";
:root[data-goodpoint-hosted] #split-view { top: 0; bottom: 0; }
`);
  for (const [file, source] of sources) writeFileSync(resolve(root, file), source);
}
