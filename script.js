'use strict';

class HARAnalyzer {
    static ROW_HEIGHT = 96;
    static OVERSCAN = 6;
    static BODY_PREVIEW_LIMIT = 200000;
    static LARGE_FILE_WARNING = 100 * 1024 * 1024;

    constructor() {
        this.harData = null;
        this.records = [];
        this.filteredRecords = [];
        this.selectedId = null;
        this.selectedIndex = -1;
        this.selectedIds = new Set();
        this.nextRecordId = 1;
        this.originalFileName = '';
        this.searchTerm = '';
        this.currentSort = 'time';
        this.filterToken = 0;
        this.searchTimer = null;
        this.renderFrame = null;
        this.documentRevision = 0;
        this.exportedRevision = 0;
        this.editingId = null;
        this.editModel = null;
        this.editDraftChanged = false;
        this.lastDeletion = null;
        this.toastTimer = null;
        this.currentFilters = {
            methods: new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OTHER']),
            statusCodes: new Set(['2xx', '3xx', '4xx', '5xx', 'other']),
            contentTypes: new Set(['html', 'css', 'js', 'json', 'image', 'other'])
        };

        this.cacheElements();
        this.initializeEventListeners();
        this.showNoSelection();
    }

    cacheElements() {
        const requiredIds = [
            'fileInput', 'chooseFileBtn', 'uploadArea', 'uploadSection', 'analyzerSection',
            'fileName', 'documentState', 'requestCount', 'searchInput', 'filterBtn',
            'filterMenu', 'saveBtn', 'clearBtn', 'selectAllCheckbox', 'selectionSummary',
            'deleteSelectedBtn', 'sortBtn', 'requestsList', 'virtualSpacer', 'virtualItems',
            'editBtn', 'deleteCurrentBtn', 'closeDetails', 'detailsContent', 'loadingOverlay',
            'loadingMessage', 'loadingProgress', 'toast', 'toastMessage', 'toastAction'
        ];

        this.el = {};
        requiredIds.forEach(id => {
            const element = document.getElementById(id);
            if (!element) throw new Error(`缺少必要界面元素: #${id}`);
            this.el[id] = element;
        });
    }

    initializeEventListeners() {
        const el = this.el;

        el.chooseFileBtn.addEventListener('click', event => {
            event.stopPropagation();
            el.fileInput.click();
        });
        el.uploadArea.addEventListener('click', () => el.fileInput.click());
        el.uploadArea.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                el.fileInput.click();
            }
        });
        el.fileInput.addEventListener('change', event => {
            const file = event.target.files[0];
            if (file) this.processFile(file);
        });
        el.uploadArea.addEventListener('dragover', event => {
            event.preventDefault();
            el.uploadArea.classList.add('dragover');
        });
        el.uploadArea.addEventListener('dragleave', () => el.uploadArea.classList.remove('dragover'));
        el.uploadArea.addEventListener('drop', event => {
            event.preventDefault();
            el.uploadArea.classList.remove('dragover');
            const file = event.dataTransfer.files[0];
            if (file) this.processFile(file);
        });

        el.searchInput.addEventListener('input', event => {
            clearTimeout(this.searchTimer);
            this.searchTimer = setTimeout(() => {
                this.searchTerm = event.target.value.trim().toLowerCase();
                this.clearBatchSelection();
                this.applyFilters({ resetScroll: true });
            }, 250);
        });

        el.filterBtn.addEventListener('click', event => {
            event.stopPropagation();
            const open = el.filterMenu.classList.toggle('show');
            el.filterBtn.setAttribute('aria-expanded', String(open));
        });
        el.filterMenu.addEventListener('click', event => event.stopPropagation());
        el.filterMenu.addEventListener('change', () => {
            this.updateFilters();
            this.clearBatchSelection();
            this.applyFilters({ resetScroll: true });
        });
        document.addEventListener('click', () => {
            el.filterMenu.classList.remove('show');
            el.filterBtn.setAttribute('aria-expanded', 'false');
        });

        el.clearBtn.addEventListener('click', () => this.clearData());
        el.saveBtn.addEventListener('click', () => this.downloadHAR());
        el.closeDetails.addEventListener('click', () => this.clearSelection());
        el.editBtn.addEventListener('click', () => this.beginEdit());
        el.deleteCurrentBtn.addEventListener('click', () => {
            if (this.selectedId !== null) this.deleteRecords(new Set([this.selectedId]));
        });
        el.deleteSelectedBtn.addEventListener('click', () => this.deleteRecords(new Set(this.selectedIds)));
        el.selectAllCheckbox.addEventListener('change', event => this.toggleSelectAll(event.target.checked));
        el.sortBtn.addEventListener('click', event => this.showSortMenu(event.currentTarget));
        el.toastAction.addEventListener('click', () => this.undoLastDeletion());

        el.requestsList.addEventListener('scroll', () => {
            if (this.renderFrame !== null) return;
            this.renderFrame = requestAnimationFrame(() => {
                this.renderFrame = null;
                this.renderVirtualWindow();
                this.syncDetailsPanelScroll();
            });
        });
        el.virtualItems.addEventListener('click', event => this.handleListClick(event));
        el.virtualItems.addEventListener('change', event => this.handleListChange(event));
        document.addEventListener('keydown', event => this.handleKeyboardNavigation(event));
        window.addEventListener('beforeunload', event => {
            if (!this.hasUnexportedChanges() && !this.editDraftChanged) return;
            event.preventDefault();
            event.returnValue = '';
        });
    }

    hasUnexportedChanges() {
        return this.documentRevision !== this.exportedRevision;
    }

    canDiscardCurrentWork(message) {
        if (!this.hasUnexportedChanges() && !this.editDraftChanged) return true;
        return window.confirm(message);
    }

    processFile(file) {
        if (!/\.(har|json)$/i.test(file.name)) {
            window.alert('请选择有效的 HAR 文件（.har 或 .json）。');
            this.el.fileInput.value = '';
            return;
        }
        if (!this.canDiscardCurrentWork('当前修改尚未导出，打开新文件将丢失这些修改。是否继续？')) {
            this.el.fileInput.value = '';
            return;
        }
        if (file.size > HARAnalyzer.LARGE_FILE_WARNING &&
            !window.confirm(`文件大小为 ${this.formatBytes(file.size)}，超过建议的 100 MB。浏览器可能需要较多内存，是否继续？`)) {
            this.el.fileInput.value = '';
            return;
        }

        this.showLoading(true, '正在读取 HAR 文件…', 0);
        const reader = new FileReader();
        reader.onprogress = event => {
            if (event.lengthComputable) this.showLoading(true, '正在读取 HAR 文件…', event.loaded / event.total * 100);
        };
        reader.onerror = () => {
            this.showLoading(false);
            window.alert('读取文件失败。');
        };
        reader.onload = event => {
            this.showLoading(true, '正在解析 HAR 数据…');
            setTimeout(() => {
                try {
                    this.parseHARData(JSON.parse(event.target.result), file.name);
                } catch (error) {
                    console.error('解析 HAR 文件失败:', error);
                    this.showLoading(false);
                    window.alert(`HAR 文件格式错误：${error.message}`);
                }
            }, 0);
        };
        reader.readAsText(file);
    }

    parseHARData(harContent, fileName = 'document.har') {
        if (!harContent || !harContent.log || !Array.isArray(harContent.log.entries)) {
            throw new Error('缺少 log.entries 数组');
        }

        ++this.filterToken;
        this.harData = harContent;
        this.originalFileName = fileName;
        this.nextRecordId = 1;
        this.records = harContent.log.entries.map(entry => ({ id: this.nextRecordId++, entry }));
        this.filteredRecords = [...this.records];
        this.selectedId = null;
        this.selectedIndex = -1;
        this.selectedIds.clear();
        this.editingId = null;
        this.editModel = null;
        this.editDraftChanged = false;
        this.lastDeletion = null;
        this.documentRevision = 0;
        this.exportedRevision = 0;
        this.resetFilters();

        this.el.fileName.textContent = fileName;
        this.el.uploadSection.hidden = true;
        this.el.analyzerSection.hidden = false;
        this.updateDocumentState();
        this.updateRequestCount();
        this.updateSelectionControls();
        this.showNoSelection();
        this.renderRequestsList(true);
        this.showLoading(false);
    }

    resetFilters() {
        this.el.searchInput.value = '';
        this.searchTerm = '';
        this.el.filterMenu.querySelectorAll('input[type="checkbox"]').forEach(input => { input.checked = true; });
        this.currentFilters.methods = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OTHER']);
        this.currentFilters.statusCodes = new Set(['2xx', '3xx', '4xx', '5xx', 'other']);
        this.currentFilters.contentTypes = new Set(['html', 'css', 'js', 'json', 'image', 'other']);
        this.currentSort = 'time';
    }

    updateFilters() {
        const checkedValues = type => new Set([...this.el.filterMenu.querySelectorAll(`input[data-filter="${type}"]:checked`)].map(input => input.value));
        this.currentFilters.methods = checkedValues('method');
        this.currentFilters.statusCodes = checkedValues('status');
        this.currentFilters.contentTypes = checkedValues('content');
    }

    async applyFilters({ resetScroll = false } = {}) {
        if (!this.harData) return;
        const token = ++this.filterToken;
        const result = [];
        const total = this.records.length;
        this.el.requestCount.textContent = '正在筛选…';

        for (let index = 0; index < total; index += 250) {
            const end = Math.min(index + 250, total);
            for (let cursor = index; cursor < end; cursor++) {
                const record = this.records[cursor];
                if (this.recordMatches(record.entry)) result.push(record);
            }
            if (end < total) await new Promise(resolve => setTimeout(resolve, 0));
            if (token !== this.filterToken) return;
        }

        this.filteredRecords = result;
        this.sortFilteredRecords(this.currentSort);
        const selectedIndex = this.filteredRecords.findIndex(record => record.id === this.selectedId);
        if (this.selectedId !== null && selectedIndex === -1) this.clearSelection({ skipDraftPrompt: true });
        else this.selectedIndex = selectedIndex;
        this.updateRequestCount();
        this.updateSelectionControls();
        this.renderRequestsList(resetScroll);
    }

    recordMatches(entry) {
        const request = entry && entry.request ? entry.request : {};
        const response = entry && entry.response ? entry.response : {};
        const method = String(request.method || '').toUpperCase();
        const methodKey = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(method) ? method : 'OTHER';
        if (!this.currentFilters.methods.has(methodKey)) return false;

        const status = Number(response.status);
        const statusKey = status >= 200 && status < 600 ? `${Math.floor(status / 100)}xx` : 'other';
        if (!this.currentFilters.statusCodes.has(statusKey)) return false;
        if (!this.currentFilters.contentTypes.has(this.getContentType(response))) return false;
        return !this.searchTerm || this.matchesSearch(entry, this.searchTerm);
    }

    matchesSearch(entry, term) {
        const request = entry && entry.request ? entry.request : {};
        const response = entry && entry.response ? entry.response : {};
        const values = [request.url, request.method, response.status, response.statusText];
        const arrays = [request.headers, request.queryString, request.cookies, response.headers, response.cookies];
        for (const value of values) if (String(value ?? '').toLowerCase().includes(term)) return true;
        for (const items of arrays) {
            if (!Array.isArray(items)) continue;
            for (const item of items) {
                if (`${item && item.name || ''}: ${item && item.value || ''}`.toLowerCase().includes(term)) return true;
            }
        }
        const requestBody = request.postData && request.postData.text;
        const responseBody = response.content && response.content.text;
        return String(requestBody ?? '').toLowerCase().includes(term) || String(responseBody ?? '').toLowerCase().includes(term);
    }

    renderRequestsList(resetScroll = false) {
        if (resetScroll) this.el.requestsList.scrollTop = 0;
        this.el.virtualSpacer.style.height = `${this.filteredRecords.length * HARAnalyzer.ROW_HEIGHT}px`;
        this.renderVirtualWindow();
    }

    renderVirtualWindow() {
        const viewport = this.el.requestsList;
        const total = this.filteredRecords.length;
        const start = Math.max(0, Math.floor(viewport.scrollTop / HARAnalyzer.ROW_HEIGHT) - HARAnalyzer.OVERSCAN);
        const visibleCount = Math.ceil((viewport.clientHeight || 600) / HARAnalyzer.ROW_HEIGHT);
        const end = Math.min(total, start + visibleCount + HARAnalyzer.OVERSCAN * 2);
        const fragment = document.createDocumentFragment();

        for (let index = start; index < end; index++) {
            fragment.appendChild(this.createRequestItem(this.filteredRecords[index], index));
        }
        this.el.virtualItems.replaceChildren(fragment);
    }

    createRequestItem(record, index) {
        const entry = record.entry || {};
        const request = entry.request || {};
        const response = entry.response || {};
        const row = this.createElement('div', 'request-item');
        row.dataset.id = String(record.id);
        row.dataset.index = String(index);
        row.style.top = `${index * HARAnalyzer.ROW_HEIGHT}px`;
        if (record.id === this.selectedId) row.classList.add('selected');

        const checkbox = this.createElement('input', 'request-checkbox');
        checkbox.type = 'checkbox';
        checkbox.dataset.action = 'select';
        checkbox.checked = this.selectedIds.has(record.id);
        checkbox.setAttribute('aria-label', `选择请求 ${index + 1}`);

        const body = this.createElement('div', 'request-item-body');
        const header = this.createElement('div', 'request-header');
        const method = this.createElement('span', `request-method method-${this.safeClass(request.method)}`, String(request.method || 'UNKNOWN'));
        const statusNumber = Number(response.status);
        const statusClass = statusNumber >= 100 ? `status-${Math.floor(statusNumber / 100)}xx` : 'status-other';
        const status = this.createElement('span', `request-status ${statusClass}`, String(response.status ?? '—'));
        header.append(method, status);

        const url = this.createElement('div', 'request-url', String(request.url || '（无 URL）'));
        url.title = String(request.url || '');
        const meta = this.createElement('div', 'request-meta');
        const contentSize = response.content && response.content.size;
        meta.append(
            this.createElement('span', '', `类型: ${this.getContentType(response)}`),
            this.createElement('span', '', `大小: ${this.formatBytes(Number(contentSize ?? response.bodySize ?? 0))}`),
            this.createElement('span', '', `时间: ${Math.round(this.totalTiming(entry.timings))}ms`)
        );
        body.append(header, url, meta);

        const deleteButton = this.createElement('button', 'row-delete');
        deleteButton.type = 'button';
        deleteButton.dataset.action = 'delete';
        deleteButton.setAttribute('aria-label', `删除请求 ${index + 1}`);
        const icon = this.createElement('i', 'fas fa-trash');
        icon.setAttribute('aria-hidden', 'true');
        deleteButton.appendChild(icon);
        row.append(checkbox, body, deleteButton);
        return row;
    }

    handleListClick(event) {
        const row = event.target.closest('.request-item');
        if (!row) return;
        const id = Number(row.dataset.id);
        if (event.target.closest('[data-action="select"]')) return;
        if (event.target.closest('[data-action="delete"]')) {
            this.deleteRecords(new Set([id]));
            return;
        }
        this.selectRecord(id);
    }

    handleListChange(event) {
        if (!event.target.matches('[data-action="select"]')) return;
        const row = event.target.closest('.request-item');
        const id = Number(row.dataset.id);
        if (event.target.checked) this.selectedIds.add(id);
        else this.selectedIds.delete(id);
        this.updateSelectionControls();
    }

    selectRecord(id) {
        if (this.editDraftChanged && id !== this.editingId && !window.confirm('当前编辑尚未保存，是否放弃修改？')) return;
        if (this.editDraftChanged) this.finishEditing();
        const index = this.filteredRecords.findIndex(record => record.id === id);
        if (index === -1) return;
        this.selectedId = id;
        this.selectedIndex = index;
        this.renderVirtualWindow();
        this.renderRequestDetails(this.filteredRecords[index]);
        this.updateDetailActions();
    }

    renderRequestDetails(record) {
        const entry = record.entry || {};
        const request = entry.request || {};
        const response = entry.response || {};
        const timing = entry.timings || {};
        const details = this.el.detailsContent;
        details.replaceChildren();

        const tabs = this.createElement('div', 'details-tabs');
        const contents = this.createElement('div', 'details-tab-contents');
        const definitions = [
            ['general', '概览'], ['request', '请求'], ['response', '响应'], ['timing', '时间']
        ];
        definitions.forEach(([name, label], index) => {
            const button = this.createElement('button', `tab-button${index === 0 ? ' active' : ''}`, label);
            button.type = 'button';
            button.dataset.tab = name;
            button.addEventListener('click', () => this.switchTab(name));
            tabs.appendChild(button);
            const content = this.createElement('div', `tab-content${index === 0 ? ' active' : ''}`);
            content.id = `${name}-tab`;
            contents.appendChild(content);
        });
        details.append(tabs, contents);

        this.appendInfoSection(document.getElementById('general-tab'), '基本信息', [
            ['URL', request.url ?? ''],
            ['方法', request.method ?? ''],
            ['状态码', `${response.status ?? ''} ${response.statusText ?? ''}`.trim()],
            ['内容类型', response.content && response.content.mimeType || this.getContentType(response)],
            ['响应大小', this.formatBytes(Number((response.content && response.content.size) ?? response.bodySize ?? 0))],
            ['开始时间', this.formatDate(entry.startedDateTime)]
        ]);

        const requestTab = document.getElementById('request-tab');
        this.appendInfoSection(requestTab, '请求行', [
            ['方法', request.method ?? ''], ['URL', request.url ?? ''], ['HTTP 版本', request.httpVersion ?? '']
        ]);
        this.appendPairsSection(requestTab, '请求头', request.headers);
        this.appendPairsSection(requestTab, '查询参数', request.queryString);
        this.appendPairsSection(requestTab, 'Cookie', request.cookies);
        if (request.postData) {
            this.appendInfoSection(requestTab, '请求体信息', [['MIME 类型', request.postData.mimeType ?? '']]);
            this.appendCodeSection(requestTab, '请求体', request.postData.text ?? this.formatParams(request.postData.params));
        }

        const responseTab = document.getElementById('response-tab');
        this.appendInfoSection(responseTab, '状态行', [
            ['状态码', response.status ?? ''], ['状态文本', response.statusText ?? ''], ['HTTP 版本', response.httpVersion ?? '']
        ]);
        this.appendPairsSection(responseTab, '响应头', response.headers);
        this.appendPairsSection(responseTab, 'Cookie', response.cookies);
        if (response.content) {
            this.appendInfoSection(responseTab, '响应体信息', [
                ['MIME 类型', response.content.mimeType ?? ''], ['编码', response.content.encoding ?? '纯文本']
            ]);
            if (Object.prototype.hasOwnProperty.call(response.content, 'text')) {
                this.appendCodeSection(responseTab, '响应体', response.content.text ?? '');
            }
        }

        this.appendInfoSection(document.getElementById('timing-tab'), '时间分析', [
            ['DNS 查询', this.formatTiming(timing.dns)],
            ['TCP 连接', this.formatTiming(timing.connect)],
            ['SSL 握手', this.formatTiming(timing.ssl)],
            ['发送请求', this.formatTiming(timing.send)],
            ['等待响应', this.formatTiming(timing.wait)],
            ['接收响应', this.formatTiming(timing.receive)],
            ['阻塞', this.formatTiming(timing.blocked)],
            ['总时间', `${Math.round(this.totalTiming(timing))}ms`]
        ]);
    }

    switchTab(name) {
        this.el.detailsContent.querySelectorAll('.tab-button').forEach(button => {
            button.classList.toggle('active', button.dataset.tab === name);
        });
        this.el.detailsContent.querySelectorAll('.tab-content').forEach(content => {
            content.classList.toggle('active', content.id === `${name}-tab`);
        });
    }

    appendInfoSection(parent, title, rows) {
        const section = this.createElement('section', 'detail-section');
        section.appendChild(this.createElement('h3', '', title));
        const table = this.createElement('table', 'detail-table');
        const body = document.createElement('tbody');
        rows.forEach(([label, value]) => {
            const row = document.createElement('tr');
            const heading = this.createElement('th', '', String(label));
            heading.scope = 'row';
            row.append(heading, this.createElement('td', '', String(value ?? '')));
            body.appendChild(row);
        });
        table.appendChild(body);
        section.appendChild(table);
        parent.appendChild(section);
    }

    appendPairsSection(parent, title, items) {
        if (!Array.isArray(items) || items.length === 0) return;
        const section = this.createElement('section', 'detail-section');
        section.appendChild(this.createElement('h3', '', title));
        const table = this.createElement('table', 'detail-table');
        const head = document.createElement('thead');
        const headRow = document.createElement('tr');
        headRow.append(this.createElement('th', '', '名称'), this.createElement('th', '', '值'));
        head.appendChild(headRow);
        const body = document.createElement('tbody');
        items.forEach(item => {
            const row = document.createElement('tr');
            row.append(
                this.createElement('td', '', String(item && item.name || '')),
                this.createElement('td', '', String(item && item.value || ''))
            );
            body.appendChild(row);
        });
        table.append(head, body);
        section.appendChild(table);
        parent.appendChild(section);
    }

    appendCodeSection(parent, title, value) {
        const section = this.createElement('section', 'detail-section');
        section.appendChild(this.createElement('h3', '', title));
        const code = this.createElement('pre', 'code-block');
        const text = String(value ?? '');
        if (text.length > HARAnalyzer.BODY_PREVIEW_LIMIT) {
            code.textContent = `${text.slice(0, HARAnalyzer.BODY_PREVIEW_LIMIT)}\n\n… 已隐藏其余 ${text.length - HARAnalyzer.BODY_PREVIEW_LIMIT} 个字符`;
            const button = this.createElement('button', 'secondary-btn load-full-body', '加载完整内容');
            button.type = 'button';
            button.addEventListener('click', () => {
                code.textContent = text;
                button.remove();
            });
            section.append(code, button);
        } else {
            code.textContent = this.prettyBody(text);
            section.appendChild(code);
        }
        parent.appendChild(section);
    }

    prettyBody(text) {
        if (!text || text.length > 2 * 1024 * 1024) return text;
        try { return JSON.stringify(JSON.parse(text), null, 2); }
        catch (_) { return text; }
    }

    showNoSelection() {
        this.el.detailsContent.replaceChildren();
        const empty = this.createElement('div', 'no-selection');
        const icon = this.createElement('i', 'fas fa-mouse-pointer');
        icon.setAttribute('aria-hidden', 'true');
        empty.append(
            icon,
            this.createElement('p', '', '选择一个请求查看详细信息'),
            this.createElement('p', 'keyboard-hint', '使用 ↑↓ 键导航，Enter 键选择')
        );
        this.el.detailsContent.appendChild(empty);
    }

    beginEdit() {
        const record = this.records.find(item => item.id === this.selectedId);
        if (!record) return;
        this.editingId = record.id;
        this.editModel = this.createEditModel(record.entry);
        this.editDraftChanged = false;
        this.setEditingControls(true);
        this.renderEditForm();
    }

    createEditModel(entry) {
        const request = entry.request || {};
        const response = entry.response || {};
        const postData = request.postData || {};
        const content = response.content || {};
        const timing = entry.timings || {};
        const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
        const clonePairs = items => Array.isArray(items) ? items.map(item => ({ ...(item || {}) })) : [];
        return {
            startedDateTime: String(entry.startedDateTime || ''),
            request: {
                method: String(request.method || ''),
                url: String(request.url || ''),
                httpVersion: String(request.httpVersion || ''),
                headers: clonePairs(request.headers),
                queryString: clonePairs(request.queryString),
                cookies: clonePairs(request.cookies),
                hadPostData: Boolean(request.postData),
                hadPostDataText: hasOwn(postData, 'text'),
                bodyTextChanged: false,
                postData: { ...postData, mimeType: String(postData.mimeType || ''), text: String(postData.text || '') }
            },
            response: {
                status: String(response.status ?? ''),
                statusText: String(response.statusText || ''),
                httpVersion: String(response.httpVersion || ''),
                headers: clonePairs(response.headers),
                cookies: clonePairs(response.cookies),
                hadContentText: hasOwn(content, 'text'),
                bodyDataChanged: false,
                content: {
                    ...content,
                    mimeType: String(content.mimeType || ''),
                    encoding: String(content.encoding || ''),
                    text: String(content.text || '')
                }
            },
            timings: {
                blocked: String(timing.blocked ?? -1), dns: String(timing.dns ?? -1),
                connect: String(timing.connect ?? -1), ssl: String(timing.ssl ?? -1),
                send: String(timing.send ?? -1), wait: String(timing.wait ?? -1),
                receive: String(timing.receive ?? -1)
            }
        };
    }

    renderEditForm({ restoreScroll = 0 } = {}) {
        const model = this.editModel;
        if (!model) return;
        const root = this.el.detailsContent;
        root.replaceChildren();
        const form = this.createElement('form', 'edit-form');
        form.noValidate = true;
        form.addEventListener('submit', event => {
            event.preventDefault();
            this.saveEdit();
        });

        form.appendChild(this.createElement('p', 'edit-note', '只修改下面字段；HAR 中未展示的扩展字段会原样保留。'));
        const basic = this.createEditSection('基本信息');
        const basicGrid = this.createElement('div', 'form-grid');
        basicGrid.append(
            this.createInputField('开始时间', model.startedDateTime, value => { model.startedDateTime = value; }, { placeholder: 'ISO 8601 时间' }),
            this.createInputField('请求方法', model.request.method, value => { model.request.method = value; }),
            this.createInputField('请求 URL', model.request.url, value => { model.request.url = value; }, { wide: true }),
            this.createInputField('请求 HTTP 版本', model.request.httpVersion, value => { model.request.httpVersion = value; }),
            this.createInputField('响应状态码', model.response.status, value => { model.response.status = value; }, { type: 'number' }),
            this.createInputField('响应状态文本', model.response.statusText, value => { model.response.statusText = value; }),
            this.createInputField('响应 HTTP 版本', model.response.httpVersion, value => { model.response.httpVersion = value; })
        );
        basic.appendChild(basicGrid);
        form.appendChild(basic);

        form.append(
            this.createPairsEditor('请求头', model.request.headers),
            this.createPairsEditor('查询参数', model.request.queryString),
            this.createPairsEditor('请求 Cookie', model.request.cookies)
        );

        const requestBody = this.createEditSection('请求体');
        const requestBodyGrid = this.createElement('div', 'form-grid');
        requestBodyGrid.appendChild(this.createInputField('MIME 类型', model.request.postData.mimeType, value => { model.request.postData.mimeType = value; }, { wide: true }));
        requestBody.append(requestBodyGrid, this.createTextareaField('正文', model.request.postData.text, value => {
            model.request.postData.text = value;
            model.request.bodyTextChanged = true;
        }, model.request.postData.mimeType));
        form.appendChild(requestBody);

        form.append(
            this.createPairsEditor('响应头', model.response.headers),
            this.createPairsEditor('响应 Cookie', model.response.cookies)
        );

        const responseBody = this.createEditSection('响应体');
        const responseBodyGrid = this.createElement('div', 'form-grid');
        responseBodyGrid.append(
            this.createInputField('MIME 类型', model.response.content.mimeType, value => { model.response.content.mimeType = value; }),
            this.createInputField('编码', model.response.content.encoding, value => {
                model.response.content.encoding = value;
                model.response.bodyDataChanged = true;
            }, { placeholder: '留空或 base64' })
        );
        responseBody.append(responseBodyGrid, this.createTextareaField('正文', model.response.content.text, value => {
            model.response.content.text = value;
            model.response.bodyDataChanged = true;
        }, model.response.content.mimeType));
        form.appendChild(responseBody);

        const timingSection = this.createEditSection('时间（毫秒，-1 表示不可用）');
        const timingGrid = this.createElement('div', 'form-grid timing-grid');
        const timingLabels = { blocked: '阻塞', dns: 'DNS', connect: '连接', ssl: 'SSL', send: '发送', wait: '等待', receive: '接收' };
        Object.entries(timingLabels).forEach(([key, label]) => {
            timingGrid.appendChild(this.createInputField(label, model.timings[key], value => { model.timings[key] = value; }, { type: 'number', step: 'any' }));
        });
        timingSection.appendChild(timingGrid);
        form.appendChild(timingSection);

        const actions = this.createElement('div', 'edit-actions');
        const cancel = this.createElement('button', 'secondary-btn', '取消');
        cancel.type = 'button';
        cancel.addEventListener('click', () => this.cancelEdit());
        const save = this.createElement('button', 'primary-btn', '保存本条修改');
        save.type = 'submit';
        actions.append(cancel, save);
        form.appendChild(actions);
        root.appendChild(form);
        root.scrollTop = restoreScroll;
    }

    createEditSection(title) {
        const section = this.createElement('section', 'edit-section');
        section.appendChild(this.createElement('h3', '', title));
        return section;
    }

    createInputField(label, value, setter, options = {}) {
        const wrapper = this.createElement('label', `form-field${options.wide ? ' wide' : ''}`);
        wrapper.appendChild(this.createElement('span', '', label));
        const input = document.createElement('input');
        input.type = options.type || 'text';
        if (options.step) input.step = options.step;
        if (options.placeholder) input.placeholder = options.placeholder;
        input.value = value;
        input.addEventListener('input', () => {
            setter(input.value);
            this.editDraftChanged = true;
        });
        wrapper.appendChild(input);
        return wrapper;
    }

    createTextareaField(label, value, setter, mimeType) {
        const wrapper = this.createElement('label', 'form-field wide textarea-field');
        const header = this.createElement('span', 'textarea-label', label);
        const formatButton = this.createElement('button', 'text-btn', '格式化 JSON');
        formatButton.type = 'button';
        formatButton.hidden = !String(mimeType || '').toLowerCase().includes('json');
        const textarea = document.createElement('textarea');
        textarea.rows = 9;
        textarea.spellcheck = false;
        textarea.value = value;
        textarea.addEventListener('input', () => {
            setter(textarea.value);
            this.editDraftChanged = true;
        });
        formatButton.addEventListener('click', () => {
            try {
                textarea.value = JSON.stringify(JSON.parse(textarea.value), null, 2);
                setter(textarea.value);
                this.editDraftChanged = true;
            } catch (_) {
                window.alert('正文不是有效的 JSON，未进行格式化。');
            }
        });
        header.appendChild(formatButton);
        wrapper.append(header, textarea);
        return wrapper;
    }

    createPairsEditor(title, items) {
        const section = this.createEditSection(title);
        const table = this.createElement('div', 'pair-editor');
        items.forEach((item, index) => {
            const row = this.createElement('div', 'pair-row');
            const name = document.createElement('input');
            name.type = 'text';
            name.placeholder = '名称';
            name.value = String(item.name || '');
            name.addEventListener('input', () => { item.name = name.value; this.editDraftChanged = true; });
            const value = document.createElement('input');
            value.type = 'text';
            value.placeholder = '值';
            value.value = String(item.value || '');
            value.addEventListener('input', () => { item.value = value.value; this.editDraftChanged = true; });
            const remove = this.createElement('button', 'icon-btn pair-remove');
            remove.type = 'button';
            remove.setAttribute('aria-label', `删除${title}第 ${index + 1} 行`);
            const icon = this.createElement('i', 'fas fa-times');
            icon.setAttribute('aria-hidden', 'true');
            remove.appendChild(icon);
            remove.addEventListener('click', () => {
                const scroll = this.el.detailsContent.scrollTop;
                items.splice(index, 1);
                this.editDraftChanged = true;
                this.renderEditForm({ restoreScroll: scroll });
            });
            row.append(name, value, remove);
            table.appendChild(row);
        });
        const add = this.createElement('button', 'text-btn add-pair', `+ 添加${title}`);
        add.type = 'button';
        add.addEventListener('click', () => {
            const scroll = this.el.detailsContent.scrollTop;
            items.push({ name: '', value: '' });
            this.editDraftChanged = true;
            this.renderEditForm({ restoreScroll: scroll });
        });
        section.append(table, add);
        return section;
    }

    validateEditModel() {
        const model = this.editModel;
        if (!model.request.method.trim()) throw new Error('请求方法不能为空');
        if (!model.request.url.trim()) throw new Error('请求 URL 不能为空');
        try { new URL(model.request.url); }
        catch (_) { throw new Error('请求 URL 必须是完整且有效的 URL'); }
        if (model.startedDateTime && Number.isNaN(Date.parse(model.startedDateTime))) throw new Error('开始时间不是有效的 ISO 时间');

        const status = Number(model.response.status);
        if (!Number.isInteger(status) || status < 0 || status > 999) throw new Error('响应状态码必须是 0 到 999 的整数');
        Object.entries(model.timings).forEach(([key, value]) => {
            const number = Number(value);
            if (!Number.isFinite(number) || number < -1) throw new Error(`时间字段 ${key} 必须是大于等于 -1 的数字`);
        });
        const pairGroups = [
            ['请求头', model.request.headers], ['查询参数', model.request.queryString],
            ['请求 Cookie', model.request.cookies], ['响应头', model.response.headers],
            ['响应 Cookie', model.response.cookies]
        ];
        pairGroups.forEach(([label, items]) => {
            items.forEach((item, index) => {
                if (!String(item.name || '').trim() && String(item.value || '')) throw new Error(`${label}第 ${index + 1} 行缺少名称`);
            });
        });
        if (model.response.content.encoding && model.response.content.encoding.toLowerCase() !== 'base64') {
            throw new Error('响应体编码只能留空或填写 base64');
        }
    }

    saveEdit() {
        const record = this.records.find(item => item.id === this.editingId);
        if (!record || !this.editModel) return;
        try { this.validateEditModel(); }
        catch (error) { window.alert(error.message); return; }

        const model = this.editModel;
        const entry = record.entry;
        entry.request = entry.request || {};
        entry.response = entry.response || {};
        entry.timings = entry.timings || {};
        Object.assign(entry.request, {
            method: model.request.method.trim().toUpperCase(), url: model.request.url.trim(),
            httpVersion: model.request.httpVersion, headers: this.cleanPairs(model.request.headers),
            queryString: this.cleanPairs(model.request.queryString), cookies: this.cleanPairs(model.request.cookies)
        });
        if (model.request.hadPostData || model.request.postData.mimeType || model.request.bodyTextChanged) {
            const postData = { ...model.request.postData };
            if (!model.request.hadPostDataText && !model.request.bodyTextChanged) delete postData.text;
            entry.request.postData = postData;
            if (model.request.bodyTextChanged) entry.request.bodySize = this.utf8ByteLength(postData.text);
        }
        Object.assign(entry.response, {
            status: Number(model.response.status), statusText: model.response.statusText,
            httpVersion: model.response.httpVersion, headers: this.cleanPairs(model.response.headers),
            cookies: this.cleanPairs(model.response.cookies)
        });
        entry.response.content = { ...model.response.content };
        if (!model.response.hadContentText && !model.response.bodyDataChanged) delete entry.response.content.text;
        if (!entry.response.content.encoding) delete entry.response.content.encoding;
        if (model.response.bodyDataChanged) {
            entry.response.content.size = this.contentByteLength(entry.response.content.text, entry.response.content.encoding);
        }
        entry.startedDateTime = model.startedDateTime;
        Object.keys(model.timings).forEach(key => { entry.timings[key] = Number(model.timings[key]); });
        entry.time = this.totalTiming(entry.timings);

        const id = record.id;
        this.finishEditing();
        this.markDocumentChanged();
        this.applyFilters().then(() => {
            const stillVisible = this.filteredRecords.some(item => item.id === id);
            if (stillVisible) this.selectRecord(id);
            else this.clearSelection({ skipDraftPrompt: true });
        });
        this.showToast('本条请求已更新');
    }

    cancelEdit() {
        if (this.editDraftChanged && !window.confirm('放弃当前未保存的编辑？')) return;
        const id = this.editingId;
        this.finishEditing();
        const record = this.records.find(item => item.id === id);
        if (record) this.renderRequestDetails(record);
    }

    finishEditing() {
        this.editingId = null;
        this.editModel = null;
        this.editDraftChanged = false;
        this.setEditingControls(false);
    }

    setEditingControls(editing) {
        [this.el.searchInput, this.el.filterBtn, this.el.sortBtn, this.el.clearBtn,
            this.el.saveBtn, this.el.selectAllCheckbox, this.el.deleteSelectedBtn,
            this.el.editBtn, this.el.deleteCurrentBtn].forEach(control => { control.disabled = editing; });
        this.el.requestsList.classList.toggle('editing-locked', editing);
    }

    cleanPairs(items) {
        return items
            .filter(item => String(item.name || '').trim() || String(item.value || ''))
            .map(item => ({ ...item, name: String(item.name || '').trim(), value: String(item.value || '') }));
    }

    toggleSelectAll(checked) {
        this.filteredRecords.forEach(record => {
            if (checked) this.selectedIds.add(record.id);
            else this.selectedIds.delete(record.id);
        });
        this.updateSelectionControls();
        this.renderVirtualWindow();
    }

    clearBatchSelection() {
        this.selectedIds.clear();
        this.updateSelectionControls();
        this.renderVirtualWindow();
    }

    updateSelectionControls() {
        const visibleSelected = this.filteredRecords.reduce((count, record) => count + (this.selectedIds.has(record.id) ? 1 : 0), 0);
        const allVisibleSelected = this.filteredRecords.length > 0 && visibleSelected === this.filteredRecords.length;
        this.el.selectAllCheckbox.checked = allVisibleSelected;
        this.el.selectAllCheckbox.indeterminate = visibleSelected > 0 && !allVisibleSelected;
        this.el.selectionSummary.textContent = this.selectedIds.size > 0 ? `已选择 ${this.selectedIds.size} 条` : '选择当前结果';
        this.el.deleteSelectedBtn.disabled = this.editingId !== null || this.selectedIds.size === 0;
    }

    updateDetailActions() {
        const disabled = this.selectedId === null || this.editingId !== null;
        this.el.editBtn.disabled = disabled;
        this.el.deleteCurrentBtn.disabled = disabled;
    }

    deleteRecords(ids) {
        if (this.editingId !== null || ids.size === 0) return;
        const targets = this.records
            .map((record, index) => ({ record, index }))
            .filter(item => ids.has(item.record.id));
        if (targets.length === 0) return;
        if (!window.confirm(`确定删除 ${targets.length} 条请求吗？删除后可撤销一次。`)) return;

        this.lastDeletion = { items: targets, selectedId: this.selectedId };
        const deletedIds = new Set(targets.map(item => item.record.id));
        this.records = this.records.filter(record => !deletedIds.has(record.id));
        this.harData.log.entries = this.records.map(record => record.entry);
        this.selectedIds.clear();
        if (this.selectedId !== null && deletedIds.has(this.selectedId)) {
            this.selectedId = null;
            this.selectedIndex = -1;
            this.showNoSelection();
        }
        this.markDocumentChanged();
        this.updateDetailActions();
        this.applyFilters().then(() => this.showToast(`已删除 ${targets.length} 条请求`, '撤销', () => this.undoLastDeletion()));
    }

    undoLastDeletion() {
        if (!this.lastDeletion) return;
        const deletion = this.lastDeletion;
        deletion.items.sort((a, b) => a.index - b.index).forEach(item => {
            this.records.splice(Math.min(item.index, this.records.length), 0, item.record);
        });
        this.harData.log.entries = this.records.map(record => record.entry);
        this.lastDeletion = null;
        this.markDocumentChanged();
        this.applyFilters().then(() => {
            if (deletion.selectedId !== null && this.filteredRecords.some(record => record.id === deletion.selectedId)) {
                this.selectRecord(deletion.selectedId);
            }
            this.showToast('已撤销删除');
        });
    }

    showSortMenu(button) {
        if (this.editingId !== null) return;
        document.querySelector('.sort-menu')?.remove();
        const options = [
            ['time', '按时间排序'], ['url', '按 URL 排序'], ['status', '按状态码排序'],
            ['size', '按响应大小排序'], ['duration', '按响应时间排序']
        ];
        const menu = this.createElement('div', 'sort-menu');
        options.forEach(([value, label]) => {
            const option = this.createElement('button', `sort-option${this.currentSort === value ? ' active' : ''}`, label);
            option.type = 'button';
            option.addEventListener('click', () => {
                this.currentSort = value;
                this.sortFilteredRecords(value);
                this.renderRequestsList(true);
                menu.remove();
            });
            menu.appendChild(option);
        });
        const rect = button.getBoundingClientRect();
        menu.style.top = `${rect.bottom + 5}px`;
        menu.style.right = `${window.innerWidth - rect.right}px`;
        document.body.appendChild(menu);
        setTimeout(() => {
            document.addEventListener('click', event => {
                if (!menu.contains(event.target) && event.target !== button) menu.remove();
            }, { once: true });
        }, 0);
    }

    sortFilteredRecords(sortType) {
        const value = record => record.entry || {};
        this.filteredRecords.sort((leftRecord, rightRecord) => {
            const left = value(leftRecord);
            const right = value(rightRecord);
            switch (sortType) {
                case 'url': return String(left.request && left.request.url || '').localeCompare(String(right.request && right.request.url || ''));
                case 'status': return Number(left.response && left.response.status || 0) - Number(right.response && right.response.status || 0);
                case 'size': return this.responseSize(right) - this.responseSize(left);
                case 'duration': return this.totalTiming(right.timings) - this.totalTiming(left.timings);
                case 'time':
                default: return (Date.parse(left.startedDateTime) || 0) - (Date.parse(right.startedDateTime) || 0);
            }
        });
        this.selectedIndex = this.filteredRecords.findIndex(record => record.id === this.selectedId);
    }

    handleKeyboardNavigation(event) {
        if (this.el.analyzerSection.hidden || this.editingId !== null || this.filteredRecords.length === 0) return;
        if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(event.target.tagName)) return;
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            this.selectItemByIndex(this.selectedIndex > 0 ? this.selectedIndex - 1 : this.filteredRecords.length - 1);
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            this.selectItemByIndex(this.selectedIndex < this.filteredRecords.length - 1 ? this.selectedIndex + 1 : 0);
        } else if (event.key === 'Enter' && this.selectedIndex >= 0) {
            event.preventDefault();
            this.selectItemByIndex(this.selectedIndex);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            this.clearSelection();
        }
    }

    selectItemByIndex(index) {
        if (index < 0 || index >= this.filteredRecords.length) return;
        const rowTop = index * HARAnalyzer.ROW_HEIGHT;
        const rowBottom = rowTop + HARAnalyzer.ROW_HEIGHT;
        const viewTop = this.el.requestsList.scrollTop;
        const viewBottom = viewTop + this.el.requestsList.clientHeight;
        if (rowTop < viewTop) this.el.requestsList.scrollTop = rowTop;
        else if (rowBottom > viewBottom) this.el.requestsList.scrollTop = rowBottom - this.el.requestsList.clientHeight;
        this.selectRecord(this.filteredRecords[index].id);
    }

    syncDetailsPanelScroll() {
        if (this.editingId !== null) return;
        const list = this.el.requestsList;
        const details = this.el.detailsContent;
        const listRange = list.scrollHeight - list.clientHeight;
        const detailsRange = details.scrollHeight - details.clientHeight;
        if (listRange <= 0 || detailsRange <= 0) return;
        details.scrollTop = list.scrollTop / listRange * detailsRange;
    }

    clearSelection({ skipDraftPrompt = false } = {}) {
        if (this.editDraftChanged && !skipDraftPrompt && !window.confirm('当前编辑尚未保存，是否放弃修改？')) return;
        if (this.editingId !== null) this.finishEditing();
        this.selectedId = null;
        this.selectedIndex = -1;
        this.showNoSelection();
        this.updateDetailActions();
        this.renderVirtualWindow();
    }

    clearData() {
        if (!this.canDiscardCurrentWork('当前修改尚未导出，清除后将无法恢复。是否继续？')) return;
        ++this.filterToken;
        this.harData = null;
        this.records = [];
        this.filteredRecords = [];
        this.selectedIds.clear();
        this.selectedId = null;
        this.selectedIndex = -1;
        this.editingId = null;
        this.editModel = null;
        this.editDraftChanged = false;
        this.lastDeletion = null;
        this.documentRevision = 0;
        this.exportedRevision = 0;
        this.originalFileName = '';
        this.el.fileInput.value = '';
        this.el.analyzerSection.hidden = true;
        this.el.uploadSection.hidden = false;
        this.el.virtualItems.replaceChildren();
        this.el.virtualSpacer.style.height = '0';
        this.resetFilters();
        this.showNoSelection();
        this.updateDocumentState();
        this.updateSelectionControls();
        this.updateDetailActions();
    }

    serializeHAR() {
        if (!this.harData) throw new Error('尚未加载 HAR 文件');
        this.harData.log.entries = this.records.map(record => record.entry);
        return JSON.stringify(this.harData);
    }

    downloadHAR() {
        if (!this.harData) return;
        if (this.editDraftChanged) {
            window.alert('请先保存或取消当前条目的编辑，再下载 HAR。');
            return;
        }
        this.showLoading(true, '正在生成 HAR 文件…');
        setTimeout(() => {
            try {
                const blob = new Blob([this.serializeHAR()], { type: 'application/json;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement('a');
                anchor.href = url;
                anchor.download = this.getEditedFileName();
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                this.exportedRevision = this.documentRevision;
                this.updateDocumentState();
                this.showToast(`已生成 ${anchor.download}`);
            } catch (error) {
                console.error('导出 HAR 失败:', error);
                window.alert(`导出 HAR 失败：${error.message}`);
            } finally {
                this.showLoading(false);
            }
        }, 0);
    }

    getEditedFileName() {
        const name = this.originalFileName || 'document.har';
        const base = name.replace(/\.(har|json)$/i, '');
        return `${base}-edited.har`;
    }

    markDocumentChanged() {
        this.documentRevision += 1;
        this.updateDocumentState();
        this.updateRequestCount();
    }

    updateDocumentState() {
        const dirty = this.hasUnexportedChanges();
        this.el.documentState.hidden = !dirty;
        this.el.documentState.textContent = dirty ? '尚未导出' : '';
    }

    updateRequestCount() {
        const total = this.records.length;
        const visible = this.filteredRecords.length;
        this.el.requestCount.textContent = visible === total ? `${total} 个请求` : `${visible} / ${total} 个请求`;
    }

    getContentType(response = {}) {
        const headers = Array.isArray(response.headers) ? response.headers : [];
        const header = headers.find(item => String(item && item.name || '').toLowerCase() === 'content-type');
        const value = String(header && header.value || response.content && response.content.mimeType || '').toLowerCase();
        if (value.includes('text/html')) return 'html';
        if (value.includes('text/css')) return 'css';
        if (value.includes('javascript') || value.includes('text/js')) return 'js';
        if (value.includes('json')) return 'json';
        if (value.includes('image/')) return 'image';
        return 'other';
    }

    responseSize(entry) {
        const response = entry && entry.response || {};
        return Number((response.content && response.content.size) ?? response.bodySize ?? 0) || 0;
    }

    totalTiming(timing = {}) {
        const standardFields = ['blocked', 'dns', 'connect', 'send', 'wait', 'receive'];
        return standardFields.reduce((sum, key) => {
            const value = timing && timing[key];
            const number = Number(value);
            return sum + (Number.isFinite(number) && number > 0 ? number : 0);
        }, 0);
    }

    formatTiming(value) {
        const number = Number(value);
        return Number.isFinite(number) && number >= 0 ? `${number}ms` : 'N/A';
    }

    formatDate(value) {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString();
    }

    formatBytes(bytes) {
        const number = Number(bytes);
        if (!Number.isFinite(number) || number <= 0) return '0 B';
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const index = Math.min(Math.floor(Math.log(number) / Math.log(1024)), sizes.length - 1);
        return `${parseFloat((number / 1024 ** index).toFixed(2))} ${sizes[index]}`;
    }

    formatParams(params) {
        return Array.isArray(params) ? params.map(item => `${item && item.name || ''}=${item && item.value || ''}`).join('\n') : '';
    }

    utf8ByteLength(text) {
        return new Blob([String(text || '')]).size;
    }

    contentByteLength(text, encoding) {
        const value = String(text || '');
        if (String(encoding || '').toLowerCase() !== 'base64') return this.utf8ByteLength(value);
        const clean = value.replace(/\s/g, '');
        if (!clean) return 0;
        const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
        return Math.max(0, Math.floor(clean.length * 3 / 4) - padding);
    }

    safeClass(value) {
        const method = String(value || 'other').toLowerCase();
        return ['get', 'post', 'put', 'delete', 'patch'].includes(method) ? method : 'other';
    }

    createElement(tag, className = '', text = null) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== null) element.textContent = text;
        return element;
    }

    showLoading(show, message = '正在处理 HAR 文件…', progress = null) {
        this.el.loadingOverlay.hidden = !show;
        if (!show) return;
        this.el.loadingMessage.textContent = message;
        this.el.loadingProgress.hidden = progress === null;
        if (progress !== null) this.el.loadingProgress.value = Math.max(0, Math.min(100, progress));
    }

    showToast(message, actionLabel = '', action = null) {
        clearTimeout(this.toastTimer);
        this.el.toastMessage.textContent = message;
        this.el.toastAction.hidden = !action;
        this.el.toastAction.textContent = actionLabel;
        this.el.toastAction.onclick = action;
        this.el.toast.hidden = false;
        this.toastTimer = setTimeout(() => { this.el.toast.hidden = true; }, action ? 10000 : 3500);
    }
}

window.HARAnalyzer = HARAnalyzer;
document.addEventListener('DOMContentLoaded', () => {
    if (document.body.dataset.noAutoInit !== 'true' && document.getElementById('fileInput')) {
        window.harAnalyzer = new HARAnalyzer();
    }
});
