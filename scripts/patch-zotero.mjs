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
                this._hostOptions.onHostSelection?.(selectionPopup ? { ...view.hostSelection(), rect: selectionPopup.rect } : null);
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
    hostClearSelection() { this._primaryView.clearSelection(); this.focusView(); }
    hostSelection() { return this._primaryView.hostSelection(); }
    async hostPositionSelection(position) { return this._primaryView.hostPositionSelection(position); }

\tzoomIn() {`);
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
