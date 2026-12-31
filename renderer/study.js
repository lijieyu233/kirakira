// study.js —— 视频学习工作台（专题视频清单 + 零配置应用内隐藏缓存 + 极简三段式无弹窗 + 中栏分屏 + 独立副屏）
const StudyPanel = (() => {
  const LS_KEY = 'myide-study-state:v2';
  const AUDIO_LS_KEY = 'myide-study-audio:v1';
  const DOCK_LS_KEY = 'myide-study-bili-dock:v1';
  const CENTER_HEIGHT_LS_KEY = 'myide-study-center-height:v1';
  const POPOUT_PIN_LS_KEY = 'myide-study-popout-pin:v1';
  const DOC_OUTLINE_HEIGHT_KEY = 'myide-study-doc-outline-height:v1';
  const DOC_OUTLINE_COLLAPSED_KEY = 'myide-study-doc-outline-collapsed:v1';
  const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

  const STARTER_DRAWIO = `<mxfile host="MyIDE"><diagram id="study-arch" name="知识结构图"><mxGraphModel dx="1000" dy="620" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="核心主题" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="280" y="60" width="180" height="50" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;
  const STARTER_DEMO_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>课程原理交互演示</title>
<style>
  body { margin: 0; padding: 24px; font: 14px/1.6 system-ui, sans-serif; background: #181a1f; color: #e4e7ec; }
  .card { max-width: 720px; margin: 0 auto; padding: 20px; border-radius: 10px; background: #21242b; border: 1px solid #303540; }
</style>
</head>
<body>
  <div class="card">
    <h2>课程原理交互演示</h2>
    <p>可让右侧 AI 基于当前视频字幕与画面补充交互式演示内容。</p>
  </div>
</body>
</html>`;

  const WORKBENCH_LAYOUT_META = [
    { id: 'default', label: '学习左 · 文件中 · AI 右' },
    { id: 'ai-center', label: '学习左 · AI 中 · 文件右' },
    { id: 'files-left', label: '文件左 · AI 中 · 学习右' },
    { id: 'study-right', label: 'AI 左 · 文件中 · 学习右' },
  ];

  const ALWAYS_BLOCKING_SELECTORS = [
    '#modal-mask:not(.hidden)',
    'dialog[open]',
    '#launch-dialog[open]',
    '.resize-drag-overlay',
    '.study-center-drag-overlay',
    '.editor-pane-drag-overlay',
    '.img-lightbox',
    '.svg-fullscreen',
    '.md-table-fullscreen',
  ];

  const LOCAL_OVERLAY_SELECTORS = [
    '#ctx-menu:not(.hidden)',
    '#ctx-submenu:not(.hidden)',
    '#bw-dd:not(.hidden)',
    '#bw-proxy-settings:not([hidden])',
    '#theme-menu:not([hidden])',
    '#space-switcher-menu:not([hidden])',
    '#study-dir-menu:not([hidden])',
    '#toolbar-more-pop:not([hidden]):not(.hidden)',
    '.git-float-menu',
    '.diagram-context-menu',
    '.ai-reading-pop:not([hidden]):not(.hidden)',
    '.ai-perm-pop:not([hidden]):not(.hidden)',
    '.ai-engine-pop:not([hidden]):not(.hidden)',
    '.ai-ctx-pop:not([hidden]):not(.hidden)',
    '.ai-at-pop:not([hidden]):not(.hidden)',
    '#statusbar.sb-fonts-open',
    '#message-overlay .toast',
    '#cd-sync-status:not([hidden])',
    '#sb-progress:not(.hidden)',
    'body:not(.browser-fullscreen):not(.editor-fullscreen).chrome-autohide-top.chrome-peek-top #toolbar',
    'body:not(.browser-fullscreen):not(.editor-fullscreen).chrome-autohide-left.chrome-peek-left #tool-strip',
  ];

  const IC = (d) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
  const SVG = {
    subtitle: IC('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M4.5 9.8h4M10 9.8h1.5M4.5 7.2h2.2M8.2 7.2h3.3"/>'),
    video: IC('<rect x="2" y="3.2" width="12" height="9.6" rx="1.5"/><path d="M6.6 5.9l3.8 2.1-3.8 2.1z"/>'),
    folder: IC('<path d="M2 4.2h4l1.2 1.4h6.8v6.2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>'),
    folderOpen: IC('<path d="M2 5a1 1 0 0 1 1-1h3.2l1.2 1.4H13a1 1 0 0 1 1 1v.9H3.7L2 12.1z"/><path d="M2 12.1l1.5-4.4H14l-1.2 4.3a1 1 0 0 1-1 .7H3a1 1 0 0 1-1-.6z"/>'),
    pipDock: IC('<rect x="2" y="3" width="12" height="10" rx="1.4"/><rect x="3.5" y="4.5" width="4.8" height="3.4" rx=".6"/>'),
    dockHide: IC('<rect x="2" y="3" width="12" height="10" rx="1.4"/><path d="M5.5 8h5"/>'),
    chevronUp: IC('<path d="M4.2 9.8 8 6l3.8 3.8"/>'),
    chevronDown: IC('<path d="M4.2 6.2 8 10l3.8-3.8"/>'),
    chevronRight: IC('<path d="M6 3.5 10.5 8 6 12.5"/>'),
    external: IC('<path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5"/><path d="M12.5 9v4a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4"/>'),
    file: IC('<path d="M4 2.5h5.2l2.8 2.8v8.2H4z"/><path d="M9.2 2.5v2.8H12"/>'),
    filePlus: IC('<path d="M4 2.5h5.2l2.8 2.8v8.2H4z"/><path d="M9.2 2.5v2.8H12"/><path d="M8 7.5v3.6M6.2 9.3h3.6"/>'),
    folderPlus: IC('<path d="M2 4.2h4l1.2 1.4h6.8v6.2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/><path d="M8 7.4v3.4M6.3 9.1h3.4"/>'),
    diagram: IC('<rect x="2.5" y="3" width="4.5" height="3.2" rx=".7"/><rect x="9" y="9.8" width="4.5" height="3.2" rx=".7"/><path d="M7 4.6h4.2v5.2"/>'),
    expand: IC('<path d="M5.5 2.8H2.8v2.7M10.5 2.8h2.7v2.7M2.8 10.5v2.7h2.7M13.2 10.5v2.7h-2.7"/>'),
    shrink: IC('<path d="M2.8 5.5h2.7V2.8M13.2 5.5h-2.7V2.8M5.5 13.2v-2.7H2.8M10.5 13.2v-2.7h2.7"/>'),
    popout: IC('<path d="M9 2.5h4.5V7M13.3 2.7 7.6 8.4"/><path d="M12.5 9.2v3.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V4.7a1.2 1.2 0 0 1 1.2-1.2h3.1"/>'),
    more: IC('<circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/>'),
    sync: IC('<path d="M13 8a5 5 0 0 1-8.5 3.5M3 8a5 5 0 0 1 8.5-3.5"/><path d="M11.6 2.6v2.2H9.4M4.4 13.4v-2.2h2.2"/>'),
    back5: IC('<path d="M9.6 4.2 5.6 8l4 3.8"/>'),
    fwd5: IC('<path d="M6.4 4.2 10.4 8l-4 3.8"/>'),
    play: IC('<path d="M5.2 3.8l7 4.2-7 4.2z"/>'),
    pause: IC('<path d="M5.4 3.8v8.4M10.6 3.8v8.4"/>'),
    volOn: IC('<path d="M2.8 6.4h2.4l3-2.4v8l-3-2.4H2.8z"/><path d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.3 4a5.6 5.6 0 0 1 0 8"/>'),
    volOff: IC('<path d="M2.8 6.4h2.4l3-2.4v8l-3-2.4H2.8z"/><path d="M10.6 6l3.2 4M13.8 6l-3.2 4"/>'),
    camera: IC('<path d="M2.4 5.2h2.2l1-1.6h4.8l1 1.6h2.2v7.2a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1z"/><circle cx="8" cy="8.6" r="2.1"/>'),
    spark: IC('<path d="M8 2.2l1.2 3.4L12.6 6.8 9.2 8 8 11.4 6.8 8 3.4 6.8l3.4-1.2z"/><path d="M12.4 10.8l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z"/>'),
    note: IC('<path d="M3.5 2.5h6.6l2.4 2.4v8.6H3.5z"/><path d="M5.5 7.4h5M5.5 10h3.6"/>'),
    search: IC('<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3l3.3 3.3"/>'),
    clear: IC('<path d="M4.6 4.6l6.8 6.8M11.4 4.6l-6.8 6.8"/>'),
    follow: IC('<path d="M8 3v7.6M4.8 7.6 8 10.8l3.2-3.2M3.6 13.2h8.8"/>'),
    enter: IC('<path d="M12.2 4.2v4.4a1.2 1.2 0 0 1-1.2 1.2H4.2"/><path d="M6.4 7.4 4 9.8l2.4 2.4"/>'),
    plus: IC('<path d="M8 3.2v9.6M3.2 8h9.6"/>'),
    edit: IC('<path d="M11 2.8l2.2 2.2-6.8 6.8-2.6.4.4-2.6z"/><path d="M9.6 4.2l2.2 2.2"/>'),
    sort: IC('<path d="M5 3v10M5 13l-2.1-2.1M5 13l2.1-2.1M11 13V3M11 3l-2.1 2.1M11 3l2.1 2.1"/>'),
  };

  const STUDY_CTX_ICONS = {
    grid: '<rect x="2.4" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="9" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="2.4" y="9" width="4.6" height="4.6" rx="1"/><rect x="9" y="9" width="4.6" height="4.6" rx="1"/>',
    file: '<path d="M9 1.8H4.6a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V5.2z"/><path d="M9 1.8v3.4h3.4"/>',
    diagram: '<rect x="2" y="2" width="5" height="4" rx=".7"/><rect x="9" y="10" width="5" height="4" rx=".7"/><path d="M4.5 6v6H9"/>',
    folder: '<path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/>',
    copy: '<rect x="5.4" y="5.4" width="8" height="8" rx="1"/><path d="M10.6 5.4V3.2a1 1 0 0 0-1-1H3.2a1 1 0 0 0-1 1v6.4a1 1 0 0 0 1 1h2.2"/>',
    cut: '<circle cx="4.6" cy="11.4" r="1.8"/><circle cx="11.4" cy="11.4" r="1.8"/><path d="M5.9 10.1 12 3M10.1 10.1 4 3"/>',
    paste: '<path d="M6 2.6h4M5.2 4.2H3.6a1 1 0 0 0-1 1v8.2a1 1 0 0 0 1 1h8.8a1 1 0 0 0 1-1V5.2a1 1 0 0 0-1-1h-1.6"/><rect x="5.6" y="1.6" width="4.8" height="2.6" rx=".8"/>',
    rename: '<path d="M2.4 8h1.4M4.4 4.6V11.4M11 8h2.6"/><path d="M9.6 4.6H6.2a3.4 3.4 0 0 0 0 6.8h3.4"/>',
    path: '<path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-1 1"/><path d="M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.6 8.7a2.6 2.6 0 0 0 3.7 3.7l1-1"/>',
    reveal: '<path d="M2.2 4h4.2l1.2 1.6h6.2v6.6a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/><path d="M8 7.4v3.4M6.6 8.8 8 7.4l1.4 1.4"/>',
    export: '<path d="M8 1.8v7.6M5.2 6.6 8 9.4l2.8-2.8"/><path d="M2.4 10.6v2.2a1 1 0 0 0 1 1h9.2a1 1 0 0 0 1-1v-2.2"/>',
    trash: '<path d="M2.6 4.6h10.8M5.6 4.6V2.8h4.8v1.8M4 4.6l.6 8.6h6.8l.6-8.6"/>',
    refresh: '<path d="M13 8a5 5 0 1 1-1.3-3.4"/><path d="M13 2.8v2.6h-2.6"/>',
    subtitle: '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M4.5 9.8h4M10 9.8h1.5M4.5 7.1h2.2M8.2 7.1h3.3"/>',
    mic: '<rect x="6" y="2.2" width="4" height="6.8" rx="2"/><path d="M3.6 7.8a4.4 4.4 0 0 0 8.8 0M8 12.2v1.8M5.8 14h4.4"/>',
    upload: '<path d="M8 10.6V3M5.2 5.8 8 3l2.8 2.8"/><path d="M2.4 10.6v2.2a1 1 0 0 0 1 1h9.2a1 1 0 0 0 1-1v-2.2"/>',
    external: '<path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5"/><path d="M12.5 9v4a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4"/>',
    pip: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><rect x="7.8" y="7.4" width="4.6" height="3.6" rx=".7"/>',
    outline: '<path d="M3.2 4h9.6M3.2 8h6.8M3.2 12h8.2"/>',
    note: '<path d="M3.4 2.4h6.4l2.8 2.8v8.4H3.4z"/><path d="M5.4 7.8h5.2M5.4 10.6h3.6"/>',
    demo: '<rect x="2.2" y="3" width="11.6" height="10" rx="1.6"/><path d="M6.6 5.9l3.6 2.1-3.6 2.1z"/>',
    quiz: '<circle cx="8" cy="8" r="5.6"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.7 1.4c-.6.4-1.1.7-1.1 1.5M8 11.4v.1"/>',
    spark: '<path d="M8 2.2l1.2 3.4L12.6 6.8 9.2 8 8 11.4 6.8 8 3.4 6.8l3.4-1.2z"/>',
    sliders: '<path d="M2.5 4.8h6M11 4.8h2.5M2.5 11.2h2.5M7.5 11.2h6"/><circle cx="9.8" cy="4.8" r="1.3"/><circle cx="6.2" cy="11.2" r="1.3"/>',
    check: '<path d="M3.4 8.4l3 3 6.2-6.6"/>',
  };

  function studyCtxIcon(name) {
    return '<span class="ctx-item-ic">' + (STUDY_CTX_ICONS[name]
      ? '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + STUDY_CTX_ICONS[name] + '</svg>'
      : '') + '</span>';
  }

  const playlist = {
    activeId: '',
    folders: [], // [{ id, name, collapsed, createdAt }]
    videos: [], // [{ id, mode, title, url?, path?, duration, lastTime, addedAt, cueCount, outlineCount, subtitleSource, biliLanguage, biliLanguages, legacyCourseDir, folderId }]
  };

  const state = {
    mode: 'local', // 'local' | 'bilibili'
    sourcePath: '',
    biliUrl: '',
    title: '',
    currentTime: 0,
    duration: 0,
    paused: true,
    speed: 1,
    muted: false,
    volume: 1,
    cues: [], // [{ from, to, text }]
    subtitleSource: '',
    biliLanguage: '',
    biliLanguages: [], // [{ id, name }]
    biliDock: 'mini', // 'mini' | 'hidden'
    subView: 'videos', // 'videos' | 'cues' | 'outline'
    outline: [], // [{ from, to, title, summary, keywords }]
    outlineSource: '', // '' | 'auto' | 'ai'
    withFrame: true,
    filter: '',
    lastFrameRelPath: '',
    lastFrameAbsPath: '',
    lastFrameTime: '',
    lastFrameDataUrl: '',
    frameCount: 0,
  };

  let initialized = false;
  let visible = false;
  let visibilityKnown = false;
  let pendingFsTreeRefresh = false;
  let pendingFsCacheReload = false;
  let pendingActiveTab = null;
  let hasPendingActiveTab = false;
  let pendingDocOutlineRender = false;
  let biliPollTimer = null;
  let stateRevision = 0;
  let projectLoadSeq = 0;
  let subFetching = false;
  let subTranscribing = false;
  let transcribeTaskId = '';
  let transcribeProgress = null;
  let lastSubError = null;
  let biliConnState = 'idle'; // 'idle' | 'linked' | 'paused' | 'no-video' | 'error'
  let biliActivated = false;

  let biliDockMounted = false;
  let biliDockMountSeq = 0;
  let popoutOpenMountSeq = 0;
  let biliBlackAudioKey = '';
  let biliBlackAudioSince = 0;
  const biliCodecHealedKeys = new Set();
  let centerStageMode = false;
  let popoutMode = false;
  let popoutPinned = true;
  let localCollapsed = false;
  let centerHeightPx = 0;
  let dockSyncRaf = null;
  let dockSyncInFlight = false;
  let dockSyncDirty = false;
  let dockForceNavigateNext = false;
  let dockExplicitSeekNext = false;
  const biliMetaFetching = new Set();
  let lastDockRectKey = '';
  let lastDockTargetKey = '';
  let dockObserversAttached = false;
  let dockRectRetryCount = 0;
  let fsChangeTimer = null;

  let autoFollow = true;
  let lastActiveCueIdx = -1;
  let lastActiveOutlineIdx = -1;
  let lastScrollTop = 0;
  let programmaticScrollUntil = 0;
  let programmaticTargetTop = null;
  let programmaticDir = 0;

  let addBarOpen = false;
  let addModalBox = null;
  let addFolderSelectEl = null;
  let editingVideoId = '';
  let editingFolderId = '';
  let lastRemovedUndo = null;
  let undoTimer = null;

  let loadedScopeRoot = '';
  let scopeSwitching = false;
  let lastWatchedScopeRoot = '';
  let suppressingVideoEvents = false;
  let cacheScopeInfo = { cacheBase: '', scopeId: 'global', scopeDir: '' };
  const selfCacheWrites = new Map();

  let boundNoteAbsPath = '';
  let boundNoteVideos = [];
  let boundNoteActiveId = '';
  let lastBoundVideos = [];
  let activeFileLoadSeq = 0;
  let lastHandledFileKey = '';
  let lastHandledStudySig = '';
  let studyScopeOverride = undefined;
  let scopeInitialized = false;
  const fileTreeCache = new Map();
  const fileTreeExpanded = new Set();
  const fileTreeLoading = new Set();
  const fileTreeErrors = new Map();
  let fileTreeSelectedPath = '';
  let fileTreeLoadSeq = 0;
  let fileTreeFilterQuery = '';
  let fileTreeSortBy = 'name';
  let fileTreeClipboard = null;

  let rootEl = null;
  let videoEl = null;
  let mediaCardEl = null;
  let emptyVideoEl = null;
  let emptyInputEl = null;
  let emptyImportBtn = null;
  let emptyBiliSyncBtn = null;
  let videoWrapEl = null;
  let videoCornerEl = null;
  let localStatusEl = null;
  let localMiniBtn = null;
  let localCenterBtn = null;
  let localPopoutBtn = null;
  let localDockToggleBtn = null;
  let biliCardEl = null;
  let biliMiniSlotEl = null;
  let biliMiniPosterEl = null;
  let centerPosterEl = null;
  let biliMiniHintEl = null;
  let biliConnDotEl = null;
  let biliSourceTagEl = null;
  let biliDockToggleBtn = null;
  let biliMiniBtn = null;
  let biliCenterBtn = null;
  let biliPopoutBtn = null;
  let playerBarEl = null;
  let timelineEl = null;
  let timeEl = null;
  let playBtn = null;
  let speedBtn = null;
  let muteBtn = null;
  let volWrapEl = null;
  let volumeEl = null;
  let lastNonZeroVolume = 1;
  let biliAudioAppliedKey = '';
  let lastLocalAudioEditAt = 0;
  let biliAudioTimer = null;
  let biliAudioPending = null;
  let moreBtn = null;
  let quickNoteTsEl = null;
  let quickNoteInputEl = null;
  let quickToggleBtnEl = null;
  let quickNoteModalBox = null;
  let withFrameBtn = null;
  let subSectionEl = null;
  let subVideosCountEl = null;
  let subCuesCountEl = null;
  let subOutlineCountEl = null;
  let subFilesCountEl = null;
  let studyStageEl = null;
  let popoutBarEl = null;
  let actionStripEl = null;
  let playlistAddBtn = null;
  let playlistNewFolderBtn = null;
  let playlistAddBarEl = null;
  let addInputEl = null;
  let addGoBtn = null;
  let addLocalBtn = null;
  let addBiliSyncBtn = null;
  let subSearchRowEl = null;
  let subSearchEl = null;
  let subClearEl = null;
  let outlineRefreshBtn = null;
  let fileBarEl = null;
  let fileRootPathEl = null;
  let fileFilterEl = null;
  let fileSortBtn = null;
  let fileNewNoteBtn = null;
  let fileNewDirBtn = null;
  let fileRefreshBtn = null;
  let fileRevealBtn = null;
  let docOutlineResizerEl = null;
  let docOutlineEl = null;
  let docOutlineHeadEl = null;
  let docOutlineChevEl = null;
  let docOutlineFileEl = null;
  let docOutlineCountEl = null;
  let docOutlineFilterBtn = null;
  let docOutlineToggleAllBtn = null;
  let docOutlineFilterRowEl = null;
  let docOutlineFilterEl = null;
  let docOutlineFilterClearEl = null;
  let docOutlineListEl = null;
  let docOutlinePanelCollapsed = false;
  let docOutlineHeightPx = 0;
  const docOutlineState = {
    tab: null,
    docKey: '',
    headings: [],
    isMd: false,
    isJson: false,
    isDocx: false,
    activeIdx: -1,
    filter: '',
    filterOpen: false,
    collapsedNodes: new Set(),
  };
  let langBarEl = null;
  let biliLangSelectEl = null;
  let subListEl = null;
  let followPillEl = null;
  let statusBarEl = null;
  let statusEl = null;
  let undoBtnEl = null;
  let centerStageEl = null;
  let centerTitleEl = null;
  let centerMiniBtn = null;
  let centerPopoutBtn = null;
  let centerExitBtn = null;
  let centerSlotEl = null;
  let centerResizerEl = null;
  const listeners = new Set();

  function projectRoot() {
    if (window.App?.getSpaceMode) {
      return normalizeRootDir(studyScopeOverride !== undefined ? studyScopeOverride : (window.App.getStudyRoot?.() ?? ''));
    }
    if (studyScopeOverride !== undefined) {
      return normalizeRootDir(studyScopeOverride);
    }
    return normalizeRootDir(window.App?.root || '');
  }

  function getStudyRoot() {
    return projectRoot();
  }

  function normalizeRootDir(p) {
    const raw = String(p || '').trim();
    if (!raw) return '';
    if (/^[a-zA-Z]:[\\/]?$/.test(raw)) return raw.slice(0, 2) + '\\';
    if (raw === '/' || raw === '\\') return raw;
    return raw.replace(/[\\/]+$/, '');
  }

  function normPath(p) {
    return String(p || '').replace(/\//g, '\\').toLowerCase();
  }

  function isAbsPath(p) {
    return /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(String(p || '').trim());
  }

  function isPathInsideDir(targetPath, dirPath) {
    const t = normPath(targetPath).replace(/\\+$/, '');
    const d = normPath(dirPath).replace(/\\+$/, '');
    if (!t || !d) return false;
    if (t === d) return true;
    const prefix = d.endsWith('\\') ? d : d + '\\';
    return t.startsWith(prefix);
  }

  function joinPath(base, rel) {
    const cleanBase = String(base || '').replace(/[\\/]+$/, '');
    const cleanRel = String(rel || '').replace(/^[\\/]+/, '').replace(/\//g, '\\');
    return cleanBase ? `${cleanBase}\\${cleanRel}` : cleanRel;
  }

  function dirOfPath(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const idx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
    return idx >= 0 ? clean.slice(0, idx) : '';
  }

  function fileBaseName(p) {
    return String(p || '').split(/[\\/]/).pop() || String(p || '');
  }

  function fileStem(p) {
    return fileBaseName(p).replace(/\.[^.]+$/, '');
  }

  function naturalComparePaths(a, b) {
    const na = fileBaseName(a);
    const nb = fileBaseName(b);
    const cmp = na.localeCompare(nb, undefined, { numeric: true, sensitivity: 'base' });
    return cmp !== 0 ? cmp : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  }

  function toRelPath(absPath) {
    const root = projectRoot();
    if (!root || !absPath) return absPath || '';
    const nRoot = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const nAbs = String(absPath).replace(/\\/g, '/');
    if (nAbs.toLowerCase().startsWith(nRoot + '/')) {
      return nAbs.slice(nRoot.length + 1);
    }
    return absPath;
  }

  function relativePathBetweenDirs(fromDirAbs, toFileAbs) {
    const fromParts = String(fromDirAbs || '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean);
    const toParts = String(toFileAbs || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!fromParts.length || !toParts.length) return toRelPath(toFileAbs);
    if (fromParts[0].toLowerCase() !== toParts[0].toLowerCase()) return toRelPath(toFileAbs);
    let i = 0;
    while (i < fromParts.length && i < toParts.length && fromParts[i].toLowerCase() === toParts[i].toLowerCase()) i++;
    const up = new Array(fromParts.length - i).fill('..');
    return [...up, ...toParts.slice(i)].join('/');
  }

  function resolvePathInProject(p) {
    const raw = String(p || '').trim();
    if (!raw) return '';
    if (isAbsPath(raw)) return raw;
    const root = projectRoot();
    return root ? joinPath(root, raw) : raw;
  }

  function toFileUrl(absPath) {
    const raw = String(absPath || '').trim();
    if (!raw) return '';
    if (/^(?:file:|blob:|https?:|data:)/i.test(raw)) return raw;
    const normalized = raw.replace(/\\/g, '/');
    const prefix = /^[a-zA-Z]:\//.test(normalized) ? 'file:///' : 'file://';
    return prefix + normalized.split('/').map((seg, i) => (i === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
  }

  function formatTime(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function formatSpeed(val) {
    const n = Number(val) || 1;
    return n.toFixed(n % 1 === 0 ? 1 : 2) + 'x';
  }

  function normalizeBiliInput(raw) {
    const u = String(raw || '').trim();
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (/^BV[0-9A-Za-z]{8,14}/i.test(u)) return `https://www.bilibili.com/video/${u}`;
    return `https://${u}`;
  }

  function biliVideoKey(rawUrl) {
    try {
      const u = new URL(normalizeBiliInput(rawUrl));
      const m = /^\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?(?:video|bangumi\/play)\/(BV[0-9A-Za-z]{8,14}|ep\d+|ss\d+)(?:\/|$)/i.exec(u.pathname);
      if (!m) return '';
      if (/^BV/i.test(m[1])) {
        const p = Number(u.searchParams.get('p') || 1);
        return `${'BV' + m[1].slice(2)}?p=${Number.isFinite(p) && p > 0 ? p : 1}`;
      }
      return m[1].toLowerCase();
    } catch {
      return '';
    }
  }

  function normalizeCoverUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
      return s.length <= 80000 ? s : '';
    }
    try {
      const u = new URL(s.startsWith('//') ? 'https:' + s : s);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
      if (u.username || u.password || u.port) return '';
      if (u.hostname !== 'hdslb.com' && !u.hostname.endsWith('.hdslb.com')) return '';
      u.protocol = 'https:';
      return u.href;
    } catch {
      return '';
    }
  }

  function isRawBiliTitle(title, url) {
    const t = String(title || '').trim();
    if (!t) return true;
    if (/^https?:\/\//i.test(t)) return true;
    if (/^BV[0-9A-Za-z]{8,14}(?:\?p=\d+)?$/i.test(t)) return true;
    const key = biliVideoKey(url);
    return !!(key && t.toLowerCase() === key.toLowerCase());
  }

  function sanitizeCourseSlug(raw) {
    const cleaned = String(raw || '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '');
    return cleaned.slice(0, 36) || 'course';
  }

  function normalizeRelDir(rawDir) {
    return String(rawDir || '')
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s !== '.' && s !== '..')
      .join('/');
  }

  function videoMatchKey(v) {
    if (!v) return '';
    const mode = v.mode === 'bilibili' ? 'bilibili' : 'local';
    if (mode === 'bilibili') {
      const raw = String(v.url || v.biliUrl || '').trim();
      if (!raw) return '';
      const k = biliVideoKey(raw);
      return 'bili:' + (k || raw.toLowerCase());
    }
    const rawPath = String(v.path || v.sourcePath || '').trim();
    if (!rawPath) return '';
    return 'local:' + normPath(resolvePathInProject(rawPath));
  }

  function hasCurrentVideo() {
    return state.mode === 'bilibili' ? !!String(state.biliUrl || '').trim() : !!String(state.sourcePath || '').trim();
  }

  function activeVideoId() {
    if (playlist.activeId && playlist.videos.some((v) => v.id === playlist.activeId)) {
      return playlist.activeId;
    }
    const curKey = videoMatchKey(buildCurrentVideoDescriptor());
    if (curKey) {
      const hit = playlist.videos.find((v) => videoMatchKey(v) === curKey);
      if (hit) return hit.id;
    }
    return '';
  }

  function activePlaylistVideo() {
    const id = activeVideoId();
    return id ? playlist.videos.find((v) => v.id === id) || null : null;
  }

  function nextFolderId(folders) {
    let maxNum = 0;
    for (const f of folders || []) {
      const m = /^f(\d+)$/i.exec(String(f?.id || '').trim());
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `f${maxNum + 1}`;
  }

  function normalizeFolderEntry(item, usedIds = new Set()) {
    if (!item || typeof item !== 'object') return null;
    const name = String(item.name || '').trim();
    if (!name) return null;
    let id = String(item.id || '').trim().toLowerCase();
    if (!id || usedIds.has(id)) {
      let maxNum = 0;
      for (const uid of usedIds) {
        const m = /^f(\d+)$/i.exec(uid);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
      id = `f${maxNum + 1}`;
    }
    usedIds.add(id);
    return {
      id,
      name,
      collapsed: !!item.collapsed,
      createdAt: item.createdAt || new Date().toISOString(),
    };
  }

  function nextVideoId(videos) {
    let maxNum = 0;
    for (const v of videos) {
      const m = /^v(\d+)$/i.exec(String(v?.id || '').trim());
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `v${maxNum + 1}`;
  }

  function normalizePlaylistEntry(item, usedIds) {
    if (!item || typeof item !== 'object') return null;
    const rawUrl = String(item.url || item.biliUrl || '').trim();
    const rawPath = String(item.path || item.sourcePath || '').trim();
    const mode = item.mode === 'bilibili' || (!item.mode && rawUrl && !rawPath) ? 'bilibili' : 'local';
    const url = mode === 'bilibili' && rawUrl ? normalizeBiliInput(rawUrl) : '';
    const path = mode === 'local' ? rawPath : '';
    if (mode === 'bilibili' && !url) return null;
    if (mode === 'local' && !path) return null;

    let id = String(item.id || '').trim().toLowerCase();
    if (!id || usedIds.has(id)) {
      let maxNum = 0;
      for (const uid of usedIds) {
        const m = /^v(\d+)$/i.exec(uid);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
      id = `v${maxNum + 1}`;
    }
    usedIds.add(id);

    const fallbackTitle = mode === 'bilibili'
      ? (biliVideoKey(url) || url)
      : (fileStem(path) || '本地视频');
    const cleanTitle = String(item.title || '').replace(/_哔哩哔哩_bilibili$/i, '').trim() || fallbackTitle;
    return {
      id,
      mode,
      title: cleanTitle,
      ...(mode === 'bilibili' ? { url } : { path }),
      duration: Math.max(0, Math.round(Number(item.duration) || 0)),
      lastTime: Math.max(0, Math.round(Number(item.lastTime ?? item.currentTime ?? 0) || 0)),
      addedAt: item.addedAt || new Date().toISOString(),
      cueCount: Math.max(0, Math.round(Number(item.cueCount) || 0)),
      outlineCount: Math.max(0, Math.round(Number(item.outlineCount) || 0)),
      subtitleSource: String(item.subtitleSource || ''),
      biliLanguage: String(item.biliLanguage || ''),
      biliLanguages: normalizeLanguages(item.biliLanguages),
      legacyCourseDir: normalizeRelDir(item.legacyCourseDir || item.courseDir || ''),
      folderId: String(item.folderId || '').trim().toLowerCase(),
      cover: normalizeCoverUrl(item.cover),
    };
  }

  function buildCurrentVideoDescriptor() {
    if (!hasCurrentVideo()) return null;
    const isBili = state.mode === 'bilibili';
    const fallbackTitle = isBili
      ? (biliVideoKey(state.biliUrl) || state.biliUrl)
      : (fileStem(state.sourcePath) || '本地视频');
    const activeEntry = playlist.activeId ? playlist.videos.find((v) => v.id === playlist.activeId) : null;
    const curCover = activeEntry?.cover || '';
    return {
      title: state.title || fallbackTitle,
      mode: isBili ? 'bilibili' : 'local',
      ...(isBili ? { url: normalizeBiliInput(state.biliUrl) } : { path: state.sourcePath }),
      duration: Math.max(0, Math.round(state.duration || 0)),
      lastTime: Math.max(0, Math.round(state.currentTime || 0)),
      cueCount: state.cues.length,
      outlineCount: state.outline.length,
      ...(curCover ? { cover: curCover } : {}),
    };
  }

  function parseSeekTarget(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw >= 0 ? { videoId: '', seconds: raw } : null;
    }
    if (raw && typeof raw === 'object') {
      const sec = Number(raw.seconds);
      if (!Number.isFinite(sec) || sec < 0) return null;
      return { videoId: String(raw.videoId || '').trim().toLowerCase(), seconds: sec };
    }
    const str = String(raw || '').trim();
    if (!str) return null;
    const m = /^(?:(?:#study-seek=|study:\/\/seek\/))?(?:([a-z0-9_-]+)@)?(\d+(?:\.\d+)?)$/i.exec(str);
    if (!m) return null;
    const sec = Number(m[2]);
    if (!Number.isFinite(sec) || sec < 0) return null;
    return { videoId: m[1] ? m[1].toLowerCase() : '', seconds: sec };
  }

  function formatSeekLink(seconds, customTimeText = '', boundInfo = null) {
    const sec = Math.max(0, Math.floor(Number(seconds) || 0));
    const timeText = customTimeText || formatTime(sec);
    const hasBoundInfo = boundInfo && Array.isArray(boundInfo.videos) && boundInfo.videos.length > 0;
    const videos = hasBoundInfo ? boundInfo.videos : playlist.videos;
    const activeId = String(
      hasBoundInfo
        ? (boundInfo.activeId || boundInfo.videos[0]?.id || '')
        : (activeVideoId() || boundNoteActiveId || '')
    ).trim();
    if (videos.length >= 2 && activeId) {
      return `[${activeId.toUpperCase()} ${timeText}](#study-seek=${activeId.toLowerCase()}@${sec})`;
    }
    return `[${timeText}](#study-seek=${sec})`;
  }

  function normalizeLanguages(list) {
    if (!Array.isArray(list)) return [];
    return list
      .map((item) => {
        const id = String(item?.id ?? item?.lan ?? '').trim();
        if (!id) return null;
        const name = String(item?.name ?? item?.lan_doc ?? id).trim();
        return { id, name };
      })
      .filter(Boolean);
  }

  function parseTimestampToken(raw) {
    const cleaned = String(raw || '').trim().replace(',', '.');
    const parts = cleaned.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return NaN;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
    return NaN;
  }

  function parseSubtitleText(rawText, ext = '') {
    const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!text) return [];
    const lowerExt = String(ext || '').toLowerCase();

    if (lowerExt === 'json' || text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.cues)
            ? parsed.cues
            : Array.isArray(parsed?.body)
              ? parsed.body
              : [];
        const cues = list
          .map((item) => {
            const from = Number(item?.from ?? item?.start ?? 0);
            const to = Number(item?.to ?? item?.end ?? from);
            const content = String(item?.text ?? item?.content ?? '').replace(/\s+/g, ' ').trim();
            if (!content || !Number.isFinite(from) || from < 0) return null;
            return { from: Math.round(from * 100) / 100, to: Math.round(Math.max(from, Number.isFinite(to) ? to : from) * 100) / 100, text: content };
          })
          .filter(Boolean);
        if (cues.length) return cues;
      } catch {}
    }

    const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/);
    const srtCues = [];
    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length || /^WEBVTT/i.test(lines[0])) continue;
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx < 0) continue;
      const [startRaw, endRaw] = lines[timeIdx].split('-->').map((s) => s.trim().split(/\s+/)[0]);
      const from = parseTimestampToken(startRaw);
      const to = parseTimestampToken(endRaw);
      const body = lines.slice(timeIdx + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (Number.isFinite(from) && body) {
        srtCues.push({ from: Math.round(from * 100) / 100, to: Math.round((Number.isFinite(to) ? Math.max(from, to) : from) * 100) / 100, text: body });
      }
    }
    if (srtCues.length) return srtCues;

    const lineCues = [];
    for (const line of text.split(/\r?\n/)) {
      const mRange = /^\[([0-9:.]+)\s*(?:→|->|-)\s*([0-9:.]+)\]\s*(.+)$/.exec(line.trim());
      if (mRange) {
        const from = parseTimestampToken(mRange[1]);
        const to = parseTimestampToken(mRange[2]);
        if (Number.isFinite(from)) {
          lineCues.push({ from, to: Number.isFinite(to) ? Math.max(from, to) : from, text: mRange[3].trim() });
        }
        continue;
      }
      const mSingle = /^\[([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)\]\s*(.+)$/.exec(line.trim());
      if (mSingle) {
        const from = parseTimestampToken(mSingle[1]);
        if (Number.isFinite(from)) {
          lineCues.push({ from, to: from + 4, text: mSingle[2].trim() });
        }
      }
    }
    return lineCues;
  }

  function parseOutlineTime(raw) {
    if (raw === null || raw === undefined) return NaN;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    const s = String(raw).trim();
    if (!s) return NaN;
    if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if (/^\d{1,3}:\d{1,2}(?::\d{1,2})?(?:[.,]\d+)?$/.test(s)) {
      return parseTimestampToken(s);
    }
    return NaN;
  }

  function parseOutlineJson(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!text) return { sections: [], source: '' };
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.sections)
          ? parsed.sections
          : Array.isArray(parsed?.outline)
            ? parsed.outline
            : Array.isArray(parsed?.chapters)
              ? parsed.chapters
              : Array.isArray(parsed?.items)
                ? parsed.items
                : [];
      const sections = list
        .map((item, i) => {
          const rawFrom = item?.from ?? item?.start ?? item?.start_time ?? item?.startTime ?? 0;
          const from = parseOutlineTime(rawFrom);
          const rawTo = item?.to ?? item?.end ?? item?.end_time ?? item?.endTime;
          const parsedTo = rawTo === undefined || rawTo === null || rawTo === '' ? from : parseOutlineTime(rawTo);
          const to = Number.isFinite(parsedTo) ? parsedTo : from;
          const title = String(item?.title ?? item?.heading ?? item?.name ?? '').trim() || `第 ${i + 1} 节`;
          const summary = String(item?.summary ?? item?.desc ?? item?.description ?? '').replace(/\s+/g, ' ').trim();
          const kwSource = Array.isArray(item?.keywords) ? item.keywords : (Array.isArray(item?.tags) ? item.tags : []);
          const keywords = kwSource.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 5);
          if (!Number.isFinite(from) || from < 0) return null;
          return {
            from: Math.round(from * 100) / 100,
            to: Math.round(Math.max(from, to) * 100) / 100,
            title,
            summary,
            keywords,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.from - b.from);
      const source = parsed?.generatedBy === 'auto' ? 'auto' : (sections.length ? 'ai' : '');
      return { sections, source };
    } catch {
      return { sections: [], source: '' };
    }
  }

  function buildQuickOutlineFromCues(cues = state.cues) {
    if (!Array.isArray(cues) || !cues.length) return [];
    const total = cues.length;
    const startSec = cues[0].from;
    const endSec = Math.max(startSec, cues.at(-1)?.to || cues.at(-1)?.from || startSec);
    const totalSpan = Math.max(1, endSec - startSec);
    const targetSections = total <= 4 ? 1 : Math.min(8, Math.max(3, Math.round(total / 12) || Math.round(totalSpan / 180) || 4));
    const chunkSize = Math.max(1, Math.ceil(total / targetSections));
    const sections = [];
    for (let i = 0; i < total; i += chunkSize) {
      const slice = cues.slice(i, i + chunkSize);
      if (!slice.length) continue;
      const from = slice[0].from;
      const to = Math.max(from, slice.at(-1).to || slice.at(-1).from);
      const firstText = slice[0].text.replace(/[。！？!?,，；;]+$/, '');
      const title = firstText.length > 26 ? firstText.slice(0, 26) + '…' : firstText;
      const summary = slice.slice(0, 3).map((c) => c.text).join(' ').slice(0, 96);
      sections.push({
        from,
        to,
        title: `${sections.length + 1}. ${title}`,
        summary,
        keywords: [],
      });
    }
    return sections;
  }

  function findActiveCueIndex(sec) {
    if (!state.cues.length) return -1;
    let best = 0;
    for (let i = 0; i < state.cues.length; i++) {
      if (state.cues[i].from <= sec + 0.35) best = i;
      else break;
    }
    return best;
  }

  function findActiveOutlineIndex(sec) {
    if (!state.outline.length) return -1;
    let best = 0;
    for (let i = 0; i < state.outline.length; i++) {
      if (state.outline[i].from <= sec + 0.5) best = i;
      else break;
    }
    return best;
  }

  function setStatus(msg, { keepUndo = false } = {}) {
    if (statusEl) statusEl.textContent = msg || '就绪';
    if (!keepUndo && undoBtnEl && !lastRemovedUndo) {
      undoBtnEl.classList.add('hidden');
    }
    if (statusBarEl) {
      statusBarEl.classList.toggle('has-undo', Boolean(lastRemovedUndo || keepUndo));
    }
  }

  function clearUndoState() {
    clearTimeout(undoTimer);
    undoTimer = null;
    lastRemovedUndo = null;
    if (undoBtnEl) undoBtnEl.classList.add('hidden');
    if (statusBarEl) statusBarEl.classList.remove('has-undo');
  }

  function notify() {
    const snap = getState();
    for (const cb of listeners) {
      try { cb(snap); } catch {}
    }
  }

  function loadAudioPrefs() {
    try {
      const raw = localStorage.getItem(AUDIO_LS_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Number.isFinite(saved.volume)) state.volume = Math.max(0, Math.min(1, Number(saved.volume)));
        if (state.volume > 0) lastNonZeroVolume = state.volume;
        if (typeof saved.muted === 'boolean') state.muted = saved.muted;
      }
    } catch {}
    try {
      const dock = localStorage.getItem(DOCK_LS_KEY);
      if (dock === 'mini' || dock === 'hidden') state.biliDock = dock;
    } catch {}
    try {
      const pinRaw = localStorage.getItem(POPOUT_PIN_LS_KEY);
      if (pinRaw === '0' || pinRaw === 'false') popoutPinned = false;
      else if (pinRaw === '1' || pinRaw === 'true') popoutPinned = true;
    } catch {}
    try {
      const hRaw = parseFloat(localStorage.getItem(CENTER_HEIGHT_LS_KEY) || '');
      if (Number.isFinite(hRaw) && hRaw >= 120) centerHeightPx = Math.round(hRaw);
    } catch {}
    try {
      const colRaw = localStorage.getItem(DOC_OUTLINE_COLLAPSED_KEY);
      if (colRaw === '1' || colRaw === 'true') docOutlinePanelCollapsed = true;
      else if (colRaw === '0' || colRaw === 'false') docOutlinePanelCollapsed = false;
    } catch {}
    try {
      const dhRaw = parseFloat(localStorage.getItem(DOC_OUTLINE_HEIGHT_KEY) || '');
      if (Number.isFinite(dhRaw) && dhRaw >= 120) docOutlineHeightPx = Math.round(dhRaw);
    } catch {}
  }

  function saveAudioPrefs() {
    try {
      localStorage.setItem(AUDIO_LS_KEY, JSON.stringify({
        volume: state.volume,
        muted: state.muted,
      }));
    } catch {}
  }

  function applyAudioToVideo() {
    if (!videoEl) return;
    try {
      videoEl.volume = state.volume;
      videoEl.muted = !!state.muted;
    } catch {}
  }

  function sendBiliAudioNow() {
    // 方案 A：B 站音量与静音完全由原生播放器控制，不再下发遥控指令
  }

  function pushBiliAudio() {
    // 方案 A：B 站音量与静音完全由原生播放器控制
  }

  function localScopeStorageKey(root = projectRoot()) {
    return `${LS_KEY}:${root ? normPath(root) : 'global'}`;
  }

  function activePersistenceScope(explicitScopeRoot) {
    if (explicitScopeRoot !== undefined) return normalizeRootDir(explicitScopeRoot);
    return scopeInitialized ? normalizeRootDir(loadedScopeRoot) : projectRoot();
  }

  function canImplicitlyPersistScope(explicitScopeRoot) {
    if (explicitScopeRoot !== undefined) return true;
    if (scopeSwitching) return false;
    if (scopeInitialized && normPath(projectRoot()) !== normPath(loadedScopeRoot)) return false;
    return true;
  }

  function saveLocalMeta(scopeRoot = undefined) {
    if (!canImplicitlyPersistScope(scopeRoot)) return;
    const targetScope = activePersistenceScope(scopeRoot);
    try {
      localStorage.setItem(localScopeStorageKey(targetScope), JSON.stringify({
        activeId: playlist.activeId,
        folders: playlist.folders,
        videos: playlist.videos,
        speed: state.speed,
        withFrame: state.withFrame,
        subView: state.subView,
        lastFrameRelPath: state.lastFrameRelPath,
        lastFrameAbsPath: state.lastFrameAbsPath,
        lastFrameTime: state.lastFrameTime,
        frameCount: state.frameCount,
      }));
    } catch {}
  }

  /* ---------- 元数据存储（绑定项目时存于 <projectRoot>/.myide/study/，否则 userData/study-cache/global/） ---------- */
  async function ensureCacheScope(scopeRoot = projectRoot()) {
    const cleanRoot = normalizeRootDir(scopeRoot);
    if (cleanRoot && normPath(cleanRoot) !== normPath(lastWatchedScopeRoot) && window.myIDE?.study?.watchRoot) {
      lastWatchedScopeRoot = cleanRoot;
      try { void window.myIDE.study.watchRoot(cleanRoot); } catch {}
    } else if (!cleanRoot && lastWatchedScopeRoot && window.myIDE?.study?.watchRoot) {
      lastWatchedScopeRoot = '';
      try { void window.myIDE.study.watchRoot(''); } catch {}
    }
    if (window.myIDE?.study?.cacheRoot) {
      try {
        const res = await window.myIDE.study.cacheRoot(cleanRoot);
        if (res?.ok) {
          cacheScopeInfo = {
            cacheBase: res.cacheBase || '',
            scopeId: res.scopeId || (cleanRoot ? normPath(cleanRoot) : 'global'),
            scopeDir: res.scopeDir || '',
          };
          return cacheScopeInfo;
        }
      } catch {}
    }
    cacheScopeInfo = {
      cacheBase: '',
      scopeId: cleanRoot ? normPath(cleanRoot) : 'global',
      scopeDir: '',
    };
    return cacheScopeInfo;
  }

  async function readCacheFile(relPath, scopeRoot = projectRoot()) {
    if (!relPath) return { ok: false };
    if (window.myIDE?.study?.cacheRead) {
      try {
        const res = await window.myIDE.study.cacheRead(normalizeRootDir(scopeRoot), relPath);
        if (res?.scopeId || res?.scopeDir) {
          cacheScopeInfo = {
            cacheBase: cacheScopeInfo.cacheBase || '',
            scopeId: res.scopeId || cacheScopeInfo.scopeId,
            scopeDir: res.scopeDir || cacheScopeInfo.scopeDir,
          };
        }
        return res || { ok: false };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  }

  async function writeCacheFile(relPath, content, scopeRoot = projectRoot()) {
    if (!relPath) return { ok: false };
    selfCacheWrites.set(relPath, Date.now());
    if (window.myIDE?.study?.cacheWrite) {
      try {
        const res = await window.myIDE.study.cacheWrite(normalizeRootDir(scopeRoot), relPath, String(content ?? ''));
        if (res?.scopeId || res?.scopeDir) {
          cacheScopeInfo = {
            cacheBase: cacheScopeInfo.cacheBase || '',
            scopeId: res.scopeId || cacheScopeInfo.scopeId,
            scopeDir: res.scopeDir || cacheScopeInfo.scopeDir,
          };
        }
        return res || { ok: false };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  }

  async function deleteCacheFile(relPath, scopeRoot = projectRoot()) {
    if (!relPath || !window.myIDE?.study?.cacheDelete) return { ok: false };
    try {
      return await window.myIDE.study.cacheDelete(normalizeRootDir(scopeRoot), relPath);
    } catch {
      return { ok: false };
    }
  }

  function transcriptCacheRel(videoId) {
    const id = String(videoId || '').trim().toLowerCase();
    return id ? `transcript-${id}.json` : '';
  }

  function outlineCacheRel(videoId) {
    const id = String(videoId || '').trim().toLowerCase();
    return id ? `outline-${id}.json` : '';
  }

  function syncActiveIntoPlaylist({ touch = false } = {}) {
    const cur = buildCurrentVideoDescriptor();
    if (!cur) return null;
    const key = videoMatchKey(cur);
    let entry = (playlist.activeId && playlist.videos.find((v) => v.id === playlist.activeId && videoMatchKey(v) === key))
      || playlist.videos.find((v) => videoMatchKey(v) === key);
    if (!entry) {
      const id = nextVideoId(playlist.videos);
      entry = {
        id,
        mode: cur.mode,
        title: cur.title,
        ...(cur.mode === 'bilibili' ? { url: cur.url } : { path: cur.path }),
        duration: cur.duration,
        lastTime: cur.lastTime,
        addedAt: new Date().toISOString(),
        cueCount: state.cues.length,
        outlineCount: state.outline.length,
        subtitleSource: state.subtitleSource || '',
        biliLanguage: state.biliLanguage || '',
        biliLanguages: state.biliLanguages.map((l) => ({ ...l })),
        legacyCourseDir: '',
        cover: normalizeCoverUrl(cur.cover),
      };
      playlist.videos.push(entry);
    } else {
      if (state.title) entry.title = state.title;
      if (cur.mode === 'bilibili' && cur.url) entry.url = cur.url;
      if (cur.cover && !entry.cover) entry.cover = normalizeCoverUrl(cur.cover);
      if (state.duration > 0) entry.duration = Math.round(state.duration);
      entry.lastTime = Math.max(0, Math.round(state.currentTime || 0));
      entry.cueCount = state.cues.length;
      entry.outlineCount = state.outline.length;
      if (state.subtitleSource) entry.subtitleSource = state.subtitleSource;
      if (state.biliLanguage) entry.biliLanguage = state.biliLanguage;
      if (state.biliLanguages.length) entry.biliLanguages = state.biliLanguages.map((l) => ({ ...l }));
      if (touch) entry.updatedAt = new Date().toISOString();
    }
    playlist.activeId = entry.id;
    return entry;
  }

  async function persistPlaylistCache(scopeRoot = undefined) {
    if (!canImplicitlyPersistScope(scopeRoot)) return;
    const targetScope = activePersistenceScope(scopeRoot);
    saveLocalMeta(targetScope);
    const payload = JSON.stringify({
      version: 2,
      scope: targetScope,
      activeId: playlist.activeId || '',
      speed: state.speed,
      withFrame: !!state.withFrame,
      folders: playlist.folders,
      videos: playlist.videos,
      updatedAt: new Date().toISOString(),
    }, null, 2);
    await writeCacheFile('playlist.json', payload, targetScope);
  }

  async function persistTranscriptCache(videoId = activeVideoId(), cues = state.cues, source = state.subtitleSource, title = state.title, scopeRoot = undefined) {
    const rel = transcriptCacheRel(videoId);
    if (!rel || !Array.isArray(cues) || !cues.length) return;
    if (!canImplicitlyPersistScope(scopeRoot)) return;
    const targetScope = activePersistenceScope(scopeRoot);
    const payload = JSON.stringify({
      videoId,
      title,
      source: source || state.biliUrl || state.sourcePath,
      cues,
      updatedAt: new Date().toISOString(),
    }, null, 2);
    await writeCacheFile(rel, payload, targetScope);
  }

  async function persistOutlineFile(sections = state.outline, source = state.outlineSource, videoId = activeVideoId(), scopeRoot = undefined) {
    const rel = outlineCacheRel(videoId);
    if (!rel || !Array.isArray(sections) || !sections.length) return;
    if (!canImplicitlyPersistScope(scopeRoot)) return;
    const targetScope = activePersistenceScope(scopeRoot);
    const payload = JSON.stringify({
      videoId,
      title: state.title,
      generatedBy: source || 'auto',
      updatedAt: new Date().toISOString(),
      sections,
    }, null, 2);
    await writeCacheFile(rel, payload, targetScope);
  }

  function outlineSignature(sections = state.outline, source = state.outlineSource) {
    if (!Array.isArray(sections) || !sections.length) return '';
    return JSON.stringify(sections.map((s) => [s.from, s.to, s.title, s.summary, s.keywords])) + '|' + (source || '');
  }

  function cuesSignature(cues = state.cues) {
    if (!Array.isArray(cues) || !cues.length) return '0';
    return `${cues.length}|${cues[0]?.from ?? ''}:${cues[0]?.text ?? ''}|${cues.at(-1)?.to ?? ''}:${cues.at(-1)?.text ?? ''}`;
  }

  async function readVideoOutline(video, seqAtStart = projectLoadSeq, scopeRoot = projectRoot()) {
    if (!video) return { sections: [], source: '', found: false };
    const rel = outlineCacheRel(video.id);
    if (rel) {
      const res = await readCacheFile(rel, scopeRoot);
      if (seqAtStart !== projectLoadSeq) return { stale: true };
      if (res?.ok && typeof res.content === 'string') {
        const parsed = parseOutlineJson(res.content);
        if (parsed.sections.length) return { sections: parsed.sections, source: parsed.source, found: true };
      }
    }
    // 向下兼容既有项目中的只读 .study/outline.json 或历史 courseDir/outline.json
    const root = normalizeRootDir(scopeRoot);
    if (root && window.myIDE?.fs?.readFile) {
      const legacyCandidates = [];
      if (video.legacyCourseDir) legacyCandidates.push(`${video.legacyCourseDir}/outline.json`);
      legacyCandidates.push('.study/outline.json');
      for (const lRel of legacyCandidates) {
        try {
          const lr = await window.myIDE.fs.readFile(joinPath(root, lRel), 'utf8');
          if (seqAtStart !== projectLoadSeq) return { stale: true };
          if (lr && typeof lr.content === 'string') {
            const parsed = parseOutlineJson(lr.content);
            if (parsed.sections.length) return { sections: parsed.sections, source: parsed.source, found: true, fromLegacy: true };
          }
        } catch {}
      }
    }
    return { sections: [], source: '', found: false };
  }

  async function readVideoTranscript(video, seqAtStart = projectLoadSeq, scopeRoot = projectRoot()) {
    if (!video) return { cues: [], source: '', found: false };
    const rel = transcriptCacheRel(video.id);
    if (rel) {
      const res = await readCacheFile(rel, scopeRoot);
      if (seqAtStart !== projectLoadSeq) return { stale: true };
      if (res?.ok && typeof res.content === 'string') {
        const cues = parseSubtitleText(res.content, 'json');
        if (cues.length) {
          let src = video.subtitleSource || rel;
          try {
            const parsed = JSON.parse(res.content);
            if (parsed?.source) src = parsed.source;
          } catch {}
          return { cues, source: src, found: true };
        }
      }
    }
    // 向下兼容既有项目 .study/transcript.json 或视频同级目录同名字幕
    const root = normalizeRootDir(scopeRoot);
    if (root && window.myIDE?.fs?.readFile) {
      const legacyCandidates = [];
      if (video.legacyCourseDir) legacyCandidates.push(`${video.legacyCourseDir}/transcript.json`);
      legacyCandidates.push('.study/transcript.json');
      for (const lRel of legacyCandidates) {
        try {
          const lr = await window.myIDE.fs.readFile(joinPath(root, lRel), 'utf8');
          if (seqAtStart !== projectLoadSeq) return { stale: true };
          if (lr && typeof lr.content === 'string') {
            const cues = parseSubtitleText(lr.content, 'json');
            if (cues.length) return { cues, source: lRel, found: true, fromLegacy: true };
          }
        } catch {}
      }
    }
    if (video.mode === 'local' && video.path && window.myIDE?.fs?.readFile) {
      const absVideo = resolvePathInProject(video.path);
      const stem = absVideo.replace(/\.[^.]+$/, '');
      for (const ext of ['srt', 'vtt', 'json']) {
        try {
          const r = await window.myIDE.fs.readFile(`${stem}.${ext}`, 'utf8');
          if (seqAtStart !== projectLoadSeq) return { stale: true };
          if (r && typeof r.content === 'string') {
            const cues = parseSubtitleText(r.content, ext);
            if (cues.length) return { cues, source: `${stem}.${ext}`, found: true, fromSibling: true };
          }
        } catch {}
      }
    }
    return { cues: [], source: '', found: false };
  }

  async function refreshOutlineNow({ silent = false } = {}) {
    const vid = activePlaylistVideo();
    if (!vid) {
      if (!silent) setStatus('请先加载或选择一个视频');
      return { ok: false, error: '当前没有视频' };
    }
    const prevSig = outlineSignature();
    const seqAtStart = projectLoadSeq;
    const vidAtStart = vid.id;
    const candidate = await readVideoOutline(vid, seqAtStart);
    if (candidate.stale || activeVideoId() !== vidAtStart) return { ok: false, stale: true };

    const nextSig = outlineSignature(candidate.sections, candidate.source);
    const changed = nextSig !== prevSig;
    state.outline = candidate.sections;
    state.outlineSource = candidate.source;
    vid.outlineCount = candidate.sections.length;
    if (changed) {
      const prevTop = subListEl?.scrollTop || 0;
      syncUi();
      renderSubList();
      if (subListEl && prevTop > 0) subListEl.scrollTop = prevTop;
      highlightActiveCue({ forceScroll: false });
      notify();
    } else if (!silent) {
      syncUi();
    }
    if (!silent) {
      setStatus(state.outline.length ? `已刷新大纲（${state.outline.length} 章）` : '暂未找到章节大纲');
    }
    return { ok: true, changed, count: state.outline.length };
  }

  async function reloadCurrentCacheOnFsChange() {
    const scopeAtStart = projectRoot();
    const seqAtStart = projectLoadSeq;
    const vidAtStart = activeVideoId();
    const vidObj = activePlaylistVideo();

    // 检查 playlist.json 是否被外部改动
    const plRes = await readCacheFile('playlist.json', scopeAtStart);
    if (seqAtStart !== projectLoadSeq || projectRoot() !== scopeAtStart) return;
    let playlistChanged = false;
    if (plRes?.ok && typeof plRes.content === 'string') {
      try {
        const parsed = JSON.parse(plRes.content);
        if (Array.isArray(parsed?.videos)) {
          const usedFolderIds = new Set();
          const nextFolders = Array.isArray(parsed?.folders)
            ? parsed.folders.map((f) => normalizeFolderEntry(f, usedFolderIds)).filter(Boolean)
            : playlist.folders;
          const folderSet = new Set(nextFolders.map((f) => f.id));
          const usedIds = new Set();
          const normalized = parsed.videos.map((v) => normalizePlaylistEntry(v, usedIds)).filter(Boolean);
          for (const v of normalized) {
            if (v.folderId && !folderSet.has(v.folderId)) v.folderId = '';
          }
          const curFolderJson = JSON.stringify(playlist.folders.map((f) => [f.id, f.name, !!f.collapsed]));
          const nextFolderJson = JSON.stringify(nextFolders.map((f) => [f.id, f.name, !!f.collapsed]));
          const curJson = JSON.stringify(playlist.videos.map((v) => [v.id, v.title, v.mode, v.url || v.path, v.folderId || '', v.cover || '']));
          const nextJson = JSON.stringify(normalized.map((v) => [v.id, v.title, v.mode, v.url || v.path, v.folderId || '', v.cover || '']));
          if (nextJson !== curJson || nextFolderJson !== curFolderJson) {
            playlist.folders = nextFolders;
            playlist.videos = normalized;
            if (parsed.activeId && normalized.some((v) => v.id === parsed.activeId)) {
              playlist.activeId = parsed.activeId;
            }
            playlistChanged = true;
          }
        }
      } catch {}
    }

    if (!vidObj || activeVideoId() !== vidAtStart) {
      if (playlistChanged) {
        syncUi();
        renderSubList();
        notify();
      }
      return;
    }

    const prevOutlineSig = outlineSignature();
    const prevCuesSig = cuesSignature();

    const outlineCandidate = await readVideoOutline(vidObj, seqAtStart, scopeAtStart);
    if (outlineCandidate.stale || seqAtStart !== projectLoadSeq || projectRoot() !== scopeAtStart || activeVideoId() !== vidAtStart) return;

    const trCandidate = await readVideoTranscript(vidObj, seqAtStart, scopeAtStart);
    if (trCandidate.stale || seqAtStart !== projectLoadSeq || projectRoot() !== scopeAtStart || activeVideoId() !== vidAtStart) return;

    let changed = playlistChanged;
    const nextOutlineSig = outlineSignature(outlineCandidate.sections, outlineCandidate.source);
    if (nextOutlineSig !== prevOutlineSig) {
      state.outline = outlineCandidate.sections;
      state.outlineSource = outlineCandidate.source;
      vidObj.outlineCount = outlineCandidate.sections.length;
      changed = true;
    }

    if (trCandidate.cues.length && cuesSignature(trCandidate.cues) !== prevCuesSig) {
      state.cues = trCandidate.cues;
      state.subtitleSource = trCandidate.source || state.subtitleSource;
      vidObj.cueCount = trCandidate.cues.length;
      if (!state.duration && trCandidate.cues.at(-1)?.to) {
        state.duration = trCandidate.cues.at(-1).to;
        vidObj.duration = Math.round(state.duration);
      }
      changed = true;
    }

    if (changed) {
      const prevTop = subListEl?.scrollTop || 0;
      syncUi();
      renderSubList();
      if (subListEl && prevTop > 0) subListEl.scrollTop = prevTop;
      highlightActiveCue({ forceScroll: false });
      notify();
    }
  }

  function isStudyHidden() {
    if (visible || centerStageMode || popoutMode) return false;
    if (window.App?.getSpaceMode?.() === 'study') return false;
    // 真实运行时 App.renderToolStrip() 会同步 syncVisible；仅在明确处于隐藏态或非学习空间时延迟刷新
    if (visibilityKnown) return true;
    const space = window.App?.getSpaceMode?.();
    return !!space && space !== 'study';
  }

  function flushPendingWhenVisible() {
    if (isStudyHidden()) return;
    if (pendingFsTreeRefresh) {
      pendingFsTreeRefresh = false;
      void refreshStudyFileTree({ silent: true, invalidateAll: true });
    }
    if (pendingFsCacheReload) {
      pendingFsCacheReload = false;
      void reloadCurrentCacheOnFsChange();
    }
    if (hasPendingActiveTab) {
      const tabToSync = window.Viewer?.activeTab || pendingActiveTab;
      pendingActiveTab = null;
      hasPendingActiveTab = false;
      void onActiveFileChange(tabToSync);
    }
    if (pendingDocOutlineRender) {
      pendingDocOutlineRender = false;
      renderDocOutline();
    }
  }

  function scheduleFsReload(info) {
    if (!info || typeof info !== 'object') return;
    if (info.source === 'cache') {
      if (info.scopeId && cacheScopeInfo.scopeId && info.scopeId !== cacheScopeInfo.scopeId) return;
      if (!info.scopeId && info.scopeDir && cacheScopeInfo.scopeDir && normPath(info.scopeDir) !== normPath(cacheScopeInfo.scopeDir)) return;
      const changedPaths = Array.isArray(info.paths) && info.paths.length ? info.paths : (info.path ? [info.path] : []);
      if (changedPaths.length && changedPaths.every((p) => {
        const ts = selfCacheWrites.get(String(p).replace(/\\/g, '/'));
        return ts && Date.now() - ts < 450;
      })) {
        return;
      }
    } else {
      const root = projectRoot();
      if (!root) return;
      const cleanRoot = normPath(root).replace(/\\+$/, '');
      if (info.root) {
        if (normPath(info.root).replace(/\\+$/, '') !== cleanRoot) return;
      } else {
        const rawPath = String(info.path || info.filename || '');
        if (!rawPath) return;
        if (isAbsPath(rawPath) && !isPathInsideDir(rawPath, root)) return;
      }
    }
    const isInternalMyIdeOnly = info.source !== 'cache'
      && Array.isArray(info.dirs)
      && info.dirs.length > 0
      && info.dirs.every((d) => /[\\/]\.myide(?:[\\/]|$)/i.test(String(d || '')));
    // 学习界面不可见时不再立刻刷文件树与缓存，避免开发空间保存/外部改动引发隐藏态无谓 I/O 与 DOM 重建
    if (isStudyHidden()) {
      if (info.source !== 'cache' && !isInternalMyIdeOnly) pendingFsTreeRefresh = true;
      pendingFsCacheReload = true;
      return;
    }
    clearTimeout(fsChangeTimer);
    fsChangeTimer = setTimeout(() => {
      fsChangeTimer = null;
      if (isStudyHidden()) {
        if (info.source !== 'cache' && !isInternalMyIdeOnly) pendingFsTreeRefresh = true;
        pendingFsCacheReload = true;
        return;
      }
      if (info.source !== 'cache' && !isInternalMyIdeOnly) {
        pendingFsTreeRefresh = false;
        void refreshStudyFileTree({ silent: true, invalidateAll: true });
      }
      pendingFsCacheReload = false;
      void reloadCurrentCacheOnFsChange();
    }, 260);
  }

  /* ---------- Markdown YAML Frontmatter 向下兼容无损读写 ---------- */
  function isMarkdownFilePath(p) {
    return /\.(md|markdown)$/i.test(String(p || '').trim());
  }

  function splitMarkdownFrontmatter(rawText) {
    const src = String(rawText == null ? '' : rawText);
    const bom = src.startsWith('\uFEFF') ? '\uFEFF' : '';
    const content = bom ? src.slice(1) : src;
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const openMatch = /^---[ \t]*(?:\r?\n|$)/.exec(content);
    if (!openMatch) {
      return { bom, eol, hasFrontmatter: false, fmLines: [], body: content, fmEndOffset: bom.length, hasCloseNewline: false };
    }
    const afterOpen = openMatch[0].length;
    const lines = content.slice(afterOpen).split(/\r?\n/);
    let closeLineIdx = -1;
    let offset = afterOpen;
    let closeEndOffset = afterOpen;
    let hasCloseNewline = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^---[ \t]*$/.test(line)) {
        closeLineIdx = i;
        const afterClose = offset + line.length;
        const nl = /^\r?\n/.exec(content.slice(afterClose));
        hasCloseNewline = !!nl;
        closeEndOffset = afterClose + (nl ? nl[0].length : 0);
        break;
      }
      offset += line.length;
      const nl = /^\r?\n/.exec(content.slice(offset));
      if (nl) offset += nl[0].length;
    }
    if (closeLineIdx < 0) {
      return { bom, eol, hasFrontmatter: false, fmLines: [], body: content, fmEndOffset: bom.length, hasCloseNewline: false };
    }
    return {
      bom,
      eol,
      hasFrontmatter: true,
      fmLines: lines.slice(0, closeLineIdx),
      body: content.slice(closeEndOffset),
      fmEndOffset: bom.length + closeEndOffset,
      hasCloseNewline,
    };
  }

  function stripYamlComment(raw) {
    const s = String(raw || '');
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "'" && !inDouble) {
        if (inSingle && s[i + 1] === "'") { i++; continue; }
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle) {
        if (ch === '"' && s[i - 1] !== '\\') inDouble = !inDouble;
      } else if (ch === '#' && !inSingle && !inDouble) {
        if (i === 0 || /\s/.test(s[i - 1])) return s.slice(0, i);
      }
    }
    return s;
  }

  function parseYamlScalar(raw) {
    const cleaned = stripYamlComment(raw).trim();
    if (!cleaned) return '';
    if (cleaned === 'null' || cleaned === '~') return '';
    if (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2) {
      return cleaned.slice(1, -1).replace(/''/g, "'");
    }
    if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
      try { return String(JSON.parse(cleaned)); } catch {}
      return cleaned.slice(1, -1).replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    }
    return cleaned;
  }

  function parseInlineYamlMap(raw) {
    const inner = String(raw || '').trim().replace(/^\{/, '').replace(/\}$/, '').trim();
    const out = {};
    if (!inner) return out;
    const parts = [];
    let cur = '';
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "'" && !inDouble) {
        if (inSingle && inner[i + 1] === "'") { cur += "''"; i++; continue; }
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') {
        inDouble = !inDouble;
      } else if (ch === ',' && !inSingle && !inDouble) {
        parts.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = parseYamlScalar(part.slice(idx + 1));
        if (k) out[k] = v;
      }
    }
    return out;
  }

  function locateStudyYamlBlock(fmLines) {
    let startIdx = -1;
    for (let i = 0; i < fmLines.length; i++) {
      if (/^study\s*:/.test(fmLines[i])) {
        startIdx = i;
        break;
      }
    }
    if (startIdx < 0) return { startIdx: -1, endIdx: -1 };
    let endIdx = fmLines.length;
    for (let i = startIdx + 1; i < fmLines.length; i++) {
      const line = fmLines[i];
      if (/^[^\s#-][^:]*:/.test(line)) {
        endIdx = i;
        break;
      }
    }
    while (endIdx > startIdx + 1 && !String(fmLines[endIdx - 1]).trim() && endIdx < fmLines.length) {
      endIdx--;
    }
    return { startIdx, endIdx };
  }

  function normalizeBoundVideos(rawList, rawActive = '') {
    const normalized = [];
    const usedIds = new Set();
    for (const item of Array.isArray(rawList) ? rawList : []) {
      if (!item || typeof item !== 'object') continue;
      const rawUrl = String(item.url || item.biliUrl || '').trim();
      const rawPath = String(item.path || item.sourcePath || '').trim();
      const mode = item.mode === 'bilibili' || (!item.mode && rawUrl && !rawPath) ? 'bilibili' : 'local';
      const url = mode === 'bilibili' && rawUrl ? normalizeBiliInput(rawUrl) : '';
      const path = mode === 'local' ? rawPath : '';
      if (mode === 'bilibili' && !url) continue;
      if (mode === 'local' && !path) continue;
      let id = String(item.id || '').trim().toLowerCase();
      if (!id || usedIds.has(id)) id = nextVideoId(normalized);
      usedIds.add(id);
      const fallbackTitle = mode === 'bilibili'
        ? (biliVideoKey(url) || url)
        : (fileStem(path) || '本地视频');
      normalized.push({
        id,
        title: String(item.title || '').trim() || fallbackTitle,
        mode,
        ...(mode === 'bilibili' ? { url } : { path }),
        courseDir: normalizeRelDir(item.courseDir || ''),
        lastTime: Math.max(0, Math.round(Number(item.lastTime ?? item.currentTime ?? 0) || 0)),
      });
    }
    const reqActive = String(rawActive || '').trim().toLowerCase();
    const matched = normalized.find((v) => v.id === reqActive);
    const active = matched ? matched.id : (normalized[0]?.id || '');
    return { active, videos: normalized };
  }

  function parseStudyYaml(rawText) {
    const split = splitMarkdownFrontmatter(rawText);
    if (!split.hasFrontmatter) {
      return { hasStudy: false, active: '', videos: [], studySig: '' };
    }
    const { startIdx, endIdx } = locateStudyYamlBlock(split.fmLines);
    if (startIdx < 0) {
      return { hasStudy: false, active: '', videos: [], studySig: '' };
    }
    const blockLines = split.fmLines.slice(startIdx, endIdx);
    let active = '';
    const rawVideos = [];
    let inVideos = false;
    let videosKeyIndent = -1;
    let curItem = null;

    const flushItem = () => {
      if (curItem && Object.keys(curItem).length) rawVideos.push(curItem);
      curItem = null;
    };

    for (let i = 1; i < blockLines.length; i++) {
      const lineNoComment = stripYamlComment(blockLines[i]);
      if (!lineNoComment.trim()) continue;
      const indent = lineNoComment.match(/^\s*/)[0].length;
      const trimmed = lineNoComment.trim();

      if (inVideos && indent <= videosKeyIndent && !trimmed.startsWith('-')) {
        flushItem();
        inVideos = false;
      }

      if (!inVideos) {
        const kv = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
        if (!kv) continue;
        const key = kv[1];
        const rest = kv[2].trim();
        if (key === 'active') active = parseYamlScalar(rest);
        else if (key === 'videos') {
          if (rest === '[]') inVideos = false;
          else { inVideos = true; videosKeyIndent = indent; }
        }
        continue;
      }

      if (/^-(?:\s|$)/.test(trimmed)) {
        flushItem();
        const afterDash = trimmed.slice(1).trim();
        if (afterDash.startsWith('{') && afterDash.endsWith('}')) {
          curItem = parseInlineYamlMap(afterDash);
        } else {
          curItem = {};
          if (afterDash) {
            const kv = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(afterDash);
            if (kv) curItem[kv[1]] = parseYamlScalar(kv[2]);
          }
        }
        continue;
      }

      if (curItem) {
        const kv = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
        if (kv) curItem[kv[1]] = parseYamlScalar(kv[2]);
      }
    }
    flushItem();

    const norm = normalizeBoundVideos(rawVideos, active);
    const studySig = norm.videos.length ? JSON.stringify(norm) : '';
    return {
      hasStudy: true,
      active: norm.active,
      videos: norm.videos,
      studySig,
    };
  }

  function serializeYamlScalar(val) {
    if (typeof val === 'number') {
      return String(Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0);
    }
    const s = String(val ?? '');
    if (s === '') return "''";
    if (/[\r\n\u0000-\u001f]/.test(s)) return JSON.stringify(s);
    const needsQuote = /^\s|\s$/.test(s)
      || /:\s|#|\s#|\\|"/.test(s)
      || /^[-?:,{}\[\]&*#|>'"%@`]/.test(s)
      || /^(?:true|false|yes|no|on|off|null|~|[+-]?\d+(?:\.\d+)?)$/i.test(s);
    if (needsQuote) return `'${s.replace(/'/g, "''")}'`;
    return s;
  }

  function buildStudyYamlLines(studyData) {
    const norm = normalizeBoundVideos(studyData?.videos || [], studyData?.active || '');
    if (!norm.videos.length) return [];
    const lines = [
      'study:',
      `  active: ${serializeYamlScalar(norm.active)}`,
      '  videos:',
    ];
    for (const v of norm.videos) {
      lines.push(`    - id: ${serializeYamlScalar(v.id)}`);
      lines.push(`      title: ${serializeYamlScalar(v.title)}`);
      lines.push(`      mode: ${serializeYamlScalar(v.mode)}`);
      if (v.mode === 'bilibili') lines.push(`      url: ${serializeYamlScalar(v.url)}`);
      else lines.push(`      path: ${serializeYamlScalar(v.path)}`);
      if (v.courseDir) lines.push(`      courseDir: ${serializeYamlScalar(v.courseDir)}`);
      lines.push(`      lastTime: ${serializeYamlScalar(v.lastTime)}`);
    }
    return lines;
  }

  function updateMarkdownStudyFrontmatter(rawText, studyData) {
    const src = String(rawText == null ? '' : rawText);
    const split = splitMarkdownFrontmatter(src);
    const { bom, eol, hasFrontmatter, fmLines, body, fmEndOffset, hasCloseNewline } = split;
    const studyLines = buildStudyYamlLines(studyData);

    if (!hasFrontmatter) {
      if (!studyLines.length) {
        return { text: src, change: { from: 0, to: 0, insert: '' }, changed: false };
      }
      const sepAfter = body && !/^\r?\n/.test(body) ? eol : (body ? '' : eol);
      const insert = `---${eol}${studyLines.join(eol)}${eol}---${eol}${sepAfter}`;
      const change = { from: bom.length, to: bom.length, insert };
      return {
        text: src.slice(0, change.from) + change.insert + src.slice(change.to),
        change,
        changed: true,
      };
    }

    const { startIdx, endIdx } = locateStudyYamlBlock(fmLines);
    let nextFmLines;
    if (!studyLines.length) {
      if (startIdx < 0) {
        return { text: src, change: { from: 0, to: 0, insert: '' }, changed: false };
      }
      nextFmLines = [...fmLines.slice(0, startIdx), ...fmLines.slice(endIdx)];
      while (nextFmLines.length && !String(nextFmLines[nextFmLines.length - 1]).trim()) {
        nextFmLines.pop();
      }
      if (!nextFmLines.some((l) => String(l).trim())) {
        let removeTo = fmEndOffset;
        if (src.slice(fmEndOffset).startsWith(eol)) removeTo += eol.length;
        else if (src.slice(fmEndOffset).startsWith('\n')) removeTo += 1;
        const change = { from: bom.length, to: removeTo, insert: '' };
        return {
          text: src.slice(0, change.from) + src.slice(change.to),
          change,
          changed: true,
        };
      }
    } else if (startIdx >= 0) {
      nextFmLines = [...fmLines.slice(0, startIdx), ...studyLines, ...fmLines.slice(endIdx)];
    } else {
      const baseFm = [...fmLines];
      while (baseFm.length && !String(baseFm[baseFm.length - 1]).trim()) baseFm.pop();
      nextFmLines = [...baseFm, ...studyLines];
    }

    if (nextFmLines.join(eol) === fmLines.join(eol)) {
      return { text: src, change: { from: 0, to: 0, insert: '' }, changed: false };
    }
    const closeNl = hasCloseNewline || body ? eol : '';
    const insert = `---${eol}${nextFmLines.length ? nextFmLines.join(eol) + eol : ''}---${closeNl}`;
    const change = { from: bom.length, to: fmEndOffset, insert };
    return {
      text: src.slice(0, change.from) + change.insert + src.slice(change.to),
      change,
      changed: true,
    };
  }

  function findOpenViewerTab(absPath) {
    const key = normPath(absPath);
    if (!key) return null;
    if (Array.isArray(window.Viewer?.openTabs)) {
      const found = window.Viewer.openTabs.find((t) => normPath(t?.path) === key);
      if (found) return found;
    }
    if (normPath(window.Viewer?.activeTab?.path) === key) return window.Viewer.activeTab;
    return null;
  }

  function findCmForPath(absPath, openTab = null) {
    const tab = openTab || findOpenViewerTab(absPath);
    if (tab && window.Viewer?.editorFor) {
      const api = window.Viewer.editorFor(tab);
      if (api?.view) return api;
    }
    if (normPath(window.Viewer?.activeTab?.path) === normPath(absPath) && window.Viewer?.cm?.view) {
      return window.Viewer.cm;
    }
    return null;
  }

  async function readMarkdownTextForNote(absPath) {
    const openTab = findOpenViewerTab(absPath);
    const cm = findCmForPath(absPath, openTab);
    if (cm?.view) return { ok: true, content: cm.view.state.doc.toString(), fromEditor: true };
    if (openTab?.ta?.isConnected) return { ok: true, content: openTab.ta.value, fromEditor: true };
    if (openTab && typeof openTab.content === 'string') return { ok: true, content: openTab.content, fromEditor: true };
    if (!window.myIDE?.fs?.readFile) return { ok: false, content: '' };
    try {
      const res = await window.myIDE.fs.readFile(absPath, 'utf8');
      if (res && typeof res.content === 'string') return { ok: true, content: res.content, fromEditor: false };
    } catch {}
    return { ok: false, content: '' };
  }

  async function writeTextFileWithVersion(absPath, content) {
    if (!window.myIDE?.fs?.writeFile) return { error: '文件写入接口不可用' };
    const ver = await window.myIDE.fs.fileVersion?.(absPath);
    if (ver?.error) return { error: ver.error };
    const cond = ver && !ver.absent && ver.version ? { expectedVersion: ver.version } : { expectedAbsent: true };
    return window.myIDE.fs.writeFile(absPath, content, 'utf8', cond);
  }

  async function applyMarkdownEdit(absPath, { fmChange = null, appendText = '', nextText = '' } = {}) {
    const openTab = findOpenViewerTab(absPath);
    const cm = findCmForPath(absPath, openTab);
    if (cm?.view) {
      const docLen = cm.view.state.doc.length;
      const edits = [];
      if (fmChange && (fmChange.from !== fmChange.to || fmChange.insert)) {
        if (appendText && fmChange.to === docLen) {
          edits.push({ from: fmChange.from, to: fmChange.to, insert: fmChange.insert + appendText });
        } else {
          edits.push(fmChange);
          if (appendText) edits.push({ from: docLen, to: docLen, insert: appendText });
        }
      } else if (appendText) {
        edits.push({ from: docLen, to: docLen, insert: appendText });
      }
      if (edits.length) cm.view.dispatch({ changes: edits });
      return true;
    }
    if (window.Viewer?.replaceTabContent?.(absPath, nextText, fmChange && !appendText ? { changes: fmChange } : undefined)) {
      return true;
    }
    if (!window.myIDE?.fs?.writeFile) return false;
    const written = await writeTextFileWithVersion(absPath, nextText);
    if (written?.error) return false;
    if (openTab && typeof openTab.content === 'string') openTab.content = nextText;
    return true;
  }

  function applyBoundNoteState(noteAbsPath, videos, activeId) {
    boundNoteAbsPath = noteAbsPath || '';
    boundNoteVideos = Array.isArray(videos) ? videos.map((v) => ({ ...v })) : [];
    boundNoteActiveId = activeId || (boundNoteVideos[0]?.id || '');
    if (boundNoteVideos.length) {
      lastBoundVideos = boundNoteVideos.map((v) => ({ ...v }));
    }
  }

  /* ---------- 激活与恢复视频 ---------- */
  function clearLocalVideoElement() {
    if (!videoEl) return;
    suppressingVideoEvents = true;
    try {
      try { videoEl.pause?.(); } catch {}
      try { videoEl.removeAttribute?.('src'); } catch {}
      try { videoEl.load?.(); } catch {}
      videoEl.classList.remove('ready');
    } finally {
      suppressingVideoEvents = false;
    }
  }

  function localMediaMatchesRanges(ranges) {
    if (state.mode !== 'local' || !state.sourcePath || !Array.isArray(ranges) || !ranges.length) return false;
    return ranges.some((r) => r && (window.DocumentPaths ? DocumentPaths.contains(r, state.sourcePath) : normPath(r) === normPath(state.sourcePath)));
  }
  function pauseLocalMediaForPaths(ranges) {
    if (!localMediaMatchesRanges(ranges)) return false;
    try { videoEl?.pause?.(); } catch {}
    return true;
  }
  function releaseLocalMediaForPaths(ranges) {
    if (!localMediaMatchesRanges(ranges)) return false;
    clearLocalVideoElement();
    return true;
  }

  function resetCurrentPlayerState({ clearPlaylistSelection = false } = {}) {
    if (centerStageMode) void setCenterStageMode(false);
    if (popoutMode) void setPopoutMode(false, { reason: 'close', skipDockRestore: true });
    localCollapsed = false;
    state.mode = 'local';
    state.sourcePath = '';
    state.biliUrl = '';
    state.title = '';
    state.currentTime = 0;
    state.duration = 0;
    state.paused = true;
    state.cues = [];
    state.outline = [];
    state.outlineSource = '';
    state.subtitleSource = '';
    state.biliLanguage = '';
    state.biliLanguages = [];
    state.lastFrameRelPath = '';
    state.lastFrameAbsPath = '';
    state.lastFrameTime = '';
    state.lastFrameDataUrl = '';
    state.frameCount = 0;
    lastSubError = null;
    biliConnState = 'idle';
    biliActivated = false;
    autoFollow = true;
    lastActiveCueIdx = -1;
    lastActiveOutlineIdx = -1;
    if (clearPlaylistSelection) playlist.activeId = '';
    clearLocalVideoElement();
    void stopBiliPlaybackNow();
  }

  function hydrateMissingBiliMeta(videos = playlist.videos) {
    if (typeof window.myIDE?.study?.biliMeta !== 'function') return;
    const targets = (Array.isArray(videos) ? videos : []).filter((v) => {
      if (!v || v.mode !== 'bilibili' || !v.url) return false;
      const key = biliVideoKey(v.url);
      if (!key || !/^BV/i.test(key)) return false;
      if (biliMetaFetching.has(key)) return false;
      return !v.cover || isRawBiliTitle(v.title, v.url);
    });
    if (!targets.length) return;
    const scopeAtStart = activePersistenceScope();
    const batch = targets.slice(0, 6);
    let idx = 0;
    let dirty = false;
    const isScopeAlive = () => !scopeSwitching && normPath(activePersistenceScope()) === normPath(scopeAtStart);
    const worker = async () => {
      while (idx < batch.length) {
        const entry = batch[idx++];
        const key = biliVideoKey(entry.url);
        if (!key || biliMetaFetching.has(key)) continue;
        biliMetaFetching.add(key);
        try {
          const res = await window.myIDE.study.biliMeta(entry.url);
          if (!isScopeAlive()) return;
          if (!res?.ok) continue;
          const live = playlist.videos.find((v) => v.id === entry.id || videoMatchKey(v) === videoMatchKey(entry));
          if (!live) continue;
          const cover = normalizeCoverUrl(res.cover);
          if (cover && live.cover !== cover) { live.cover = cover; dirty = true; }
          const cleanT = String(res.title || '').replace(/_哔哩哔哩_bilibili$/i, '').trim();
          if (cleanT && isRawBiliTitle(live.title, live.url)) {
            live.title = cleanT;
            if (activeVideoId() === live.id) state.title = cleanT;
            dirty = true;
          }
          if (Number.isFinite(res.duration) && res.duration > 0 && !live.duration) {
            live.duration = Math.round(res.duration);
            if (activeVideoId() === live.id && !state.duration) state.duration = live.duration;
            dirty = true;
          }
        } catch {} finally {
          biliMetaFetching.delete(key);
        }
      }
    };
    const concurrency = Math.min(3, batch.length);
    void Promise.all(Array.from({ length: concurrency }, () => worker())).then(async () => {
      if (!dirty || !isScopeAlive()) return;
      await persistPlaylistCache(scopeAtStart);
      syncUi();
      if (state.subView === 'videos') renderSubList();
      notify();
    });
  }

  async function activateVideoDescriptor(video, { seekTo = undefined, pause = true, userInitiated = false, forceReload = false, activateBili = false, explicitSeek = false } = {}) {
    if (!video) return { ok: false, error: '无效的视频描述' };
    const revAtStart = ++stateRevision;
    const seq = ++projectLoadSeq;
    const scopeAtStart = projectRoot();

    const prevMode = state.mode;
    const prevKey = biliVideoKey(state.biliUrl);
    const hadBiliBefore = prevMode === 'bilibili' || !!state.biliUrl || biliDockMounted;
    const nextMode = video.mode === 'bilibili' ? 'bilibili' : 'local';
    if (video.folderId) {
      const parentFolder = playlist.folders.find((f) => f.id === video.folderId);
      if (parentFolder && parentFolder.collapsed) parentFolder.collapsed = false;
    }
    if (nextMode === 'local' && hadBiliBefore) {
      biliActivated = false;
      void stopBiliPlaybackNow();
    }
    if (centerStageMode && state.mode === 'local' && nextMode === 'bilibili' && videoEl) {
      videoEl.controls = false;
      if (videoWrapEl && videoEl.parentElement !== videoWrapEl) {
        videoWrapEl.appendChild(videoEl);
      }
    }

    state.mode = nextMode;
    state.sourcePath = nextMode === 'local' ? resolvePathInProject(video.path || '') : '';
    state.biliUrl = nextMode === 'bilibili' ? normalizeBiliInput(video.url || '') : '';
    state.title = video.title || (nextMode === 'bilibili' ? (biliVideoKey(state.biliUrl) || state.biliUrl) : fileStem(state.sourcePath));
    const hasExplicitSeek = seekTo !== undefined && seekTo !== null && Number.isFinite(Number(seekTo));
    state.currentTime = Math.max(0, hasExplicitSeek ? Number(seekTo) : (Number(video.lastTime) || 0));
    state.duration = Math.max(0, Number(video.duration) || 0);
    // 只有用户主动播放才允许以「未暂停」进入播放态。自动恢复/联动/切空间一律强制暂停：
    // 否则上次退出残留的 paused:false 会让打开学习台时立刻起播（黑屏且突然出声）。
    state.paused = (userInitiated === true && pause === false) ? false : true;
    state.cues = [];
    state.outline = [];
    state.outlineSource = '';
    state.subtitleSource = video.subtitleSource || '';
    state.biliLanguage = video.biliLanguage || '';
    state.biliLanguages = normalizeLanguages(video.biliLanguages);
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    lastActiveOutlineIdx = -1;

    // 关联/定位到专题清单条目（若是老 Frontmatter 独有视频则保持独立播放，不强行破坏专题）
    const key = videoMatchKey(video);
    const inPlaylist = playlist.videos.find((item) => item.id === video.id && videoMatchKey(item) === key)
      || playlist.videos.find((item) => videoMatchKey(item) === key);
    if (inPlaylist) {
      playlist.activeId = inPlaylist.id;
    }

    const trRes = await readVideoTranscript(inPlaylist || video, seq, scopeAtStart);
    if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
    if (trRes.found && trRes.cues.length) {
      state.cues = trRes.cues;
      state.subtitleSource = trRes.source || state.subtitleSource;
      if (inPlaylist) {
        inPlaylist.cueCount = trRes.cues.length;
        if (trRes.fromLegacy || trRes.fromSibling) {
          void persistTranscriptCache(inPlaylist.id, state.cues, state.subtitleSource, state.title, scopeAtStart);
        }
      }
    }

    const outRes = await readVideoOutline(inPlaylist || video, seq, scopeAtStart);
    if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
    if (outRes.found && outRes.sections.length) {
      state.outline = outRes.sections;
      state.outlineSource = outRes.source;
      if (inPlaylist) {
        inPlaylist.outlineCount = outRes.sections.length;
        if (outRes.fromLegacy) {
          void persistOutlineFile(state.outline, state.outlineSource, inPlaylist.id, scopeAtStart);
        }
      }
    }

    if (!state.duration && state.cues.length && state.cues.at(-1)?.to) {
      state.duration = state.cues.at(-1).to;
    }

    if (state.mode === 'local' && videoEl) {
      if (state.sourcePath) {
        localCollapsed = false;
        if (centerStageMode && centerSlotEl && videoEl.parentElement !== centerSlotEl) {
          centerSlotEl.appendChild(videoEl);
          videoEl.controls = false;
        } else if (!centerStageMode && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
          videoEl.controls = false;
          videoWrapEl.appendChild(videoEl);
        }
        videoEl.pause?.();
        videoEl.src = toFileUrl(state.sourcePath);
        videoEl.classList.add('ready');
        videoEl.playbackRate = state.speed;
        applyAudioToVideo();
        try { videoEl.currentTime = state.currentTime; } catch {}
        // 双重校验：state.paused 已在上方被强制为 true，这里再显式要求 userInitiated，
        // 杜绝任何非用户触发的恢复路径把视频拉起来。
        if (!popoutMode && userInitiated === true && pause === false && state.paused === false) {
          Promise.resolve(videoEl.play?.()).catch(() => {});
        }
      }
    } else {
      clearLocalVideoElement();
    }

    let biliNeedsDockLoad = false;
    let biliNeedsExplicitSeek = false;
    if (state.mode === 'bilibili' && state.biliUrl) {
      lastDockTargetKey = '';
      const targetKey = biliVideoKey(state.biliUrl);
      const shouldActivateBili = activateBili === true
        || (userInitiated === true && (forceReload || !biliActivated || hasExplicitSeek || explicitSeek || (prevKey && targetKey !== prevKey)));
      if (shouldActivateBili) {
        biliActivated = true;
      } else if (!userInitiated && !activateBili) {
        // 非用户显式激活（启动恢复 / 切项目 / 移除后顺延）一律停留在封面懒加载态，绝不偷加载网页
        biliActivated = false;
      }

      if (!biliActivated) {
        biliConnState = 'idle';
        if (biliDockMounted) void hideDockNow({ force: true });
      } else if (popoutMode) {
        biliConnState = 'idle';
        biliNeedsExplicitSeek = !!(explicitSeek || hasExplicitSeek);
      } else {
        const sameActivatedVideo = !forceReload && !!(prevKey && targetKey && prevKey === targetKey);
        if (sameActivatedVideo && biliDockMounted && window.myIDE?.study?.biliSeek && hasExplicitSeek) {
          await window.myIDE.study.biliSeek(state.currentTime, undefined, undefined, state.biliUrl, false).catch(() => {});
          if (seq !== projectLoadSeq || revAtStart !== stateRevision) return { ok: false, stale: true };
        } else {
          biliConnState = 'idle';
          biliNeedsDockLoad = true;
          biliNeedsExplicitSeek = !!(explicitSeek || hasExplicitSeek);
        }
      }
    } else {
      biliActivated = false;
      biliConnState = 'idle';
    }

    if (inPlaylist) {
      inPlaylist.duration = Math.max(inPlaylist.duration || 0, Math.round(state.duration || 0));
      inPlaylist.lastTime = Math.round(state.currentTime || 0);
      inPlaylist.cueCount = state.cues.length;
      inPlaylist.outlineCount = state.outline.length;
    }

    syncUi();
    renderSubList();
    highlightActiveCue({ forceScroll: true });
    syncBiliPolling({ skipImmediate: true });
    if (popoutMode && (state.mode !== 'bilibili' || biliActivated)) void setPopoutMode(true);
    else if (biliNeedsDockLoad) void syncDockNow({ forceNavigate: true, explicitSeek: biliNeedsExplicitSeek });
    else scheduleDockSync();
    await persistPlaylistCache(scopeAtStart);
    notify();
    return { ok: true, ...getState() };
  }

  /* ---------- 专题作用域与初始化加载（不再写入 .study/ 或 study/） ---------- */
  async function loadScopePlaylist({ skipPrevFlush = false } = {}) {
    clearTimeout(fsChangeTimer);
    fsChangeTimer = null;
    clearUndoState();

    const seq = ++projectLoadSeq;
    const revAtStart = stateRevision;
    const nextRoot = projectRoot();
    const scopeChanged = normPath(nextRoot) !== normPath(loadedScopeRoot);

    if (!skipPrevFlush && scopeChanged && loadedScopeRoot !== '') {
      syncActiveIntoPlaylist({ touch: false });
      await persistPlaylistCache(loadedScopeRoot);
      if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
    }

    loadedScopeRoot = nextRoot;
    biliActivated = false;
    playlist.activeId = '';
    playlist.folders = [];
    playlist.videos = [];
    if (scopeChanged && !skipPrevFlush) {
      activeFileLoadSeq++;
      lastHandledFileKey = '';
      lastHandledStudySig = '';
      applyBoundNoteState('', [], '');
      lastBoundVideos = [];
      resetCurrentPlayerState({ clearPlaylistSelection: true });
    }
    state.filter = '';
    editingVideoId = '';
    editingFolderId = '';
    if (addBarOpen) closeAddVideoModal();
    closeQuickNoteModal();

    await ensureCacheScope(nextRoot);
    if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;

    let loadedFromCache = false;
    const plRes = await readCacheFile('playlist.json', nextRoot);
    if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
    if (plRes?.ok && typeof plRes.content === 'string') {
      try {
        const parsed = JSON.parse(plRes.content);
        if (Array.isArray(parsed?.videos)) {
          const usedFolderIds = new Set();
          playlist.folders = Array.isArray(parsed?.folders)
            ? parsed.folders.map((f) => normalizeFolderEntry(f, usedFolderIds)).filter(Boolean)
            : [];
          const folderSet = new Set(playlist.folders.map((f) => f.id));
          const usedIds = new Set();
          playlist.videos = parsed.videos.map((v) => normalizePlaylistEntry(v, usedIds)).filter(Boolean).map((v) => ({
            ...v,
            folderId: v.folderId && folderSet.has(v.folderId) ? v.folderId : '',
          }));
          playlist.activeId = parsed.activeId && playlist.videos.some((v) => v.id === parsed.activeId)
            ? parsed.activeId
            : (playlist.videos[0]?.id || '');
          if (Number.isFinite(parsed.speed) && parsed.speed > 0) state.speed = parsed.speed;
          if (typeof parsed.withFrame === 'boolean') state.withFrame = parsed.withFrame;
          loadedFromCache = true;
        }
      } catch {}
    }

    if (!loadedFromCache) {
      try {
        const rawLs = localStorage.getItem(localScopeStorageKey(nextRoot));
        if (rawLs) {
          const saved = JSON.parse(rawLs);
          if (Array.isArray(saved?.videos)) {
            const usedFolderIds = new Set();
            playlist.folders = Array.isArray(saved?.folders)
              ? saved.folders.map((f) => normalizeFolderEntry(f, usedFolderIds)).filter(Boolean)
              : [];
            const folderSet = new Set(playlist.folders.map((f) => f.id));
            const usedIds = new Set();
            playlist.videos = saved.videos.map((v) => normalizePlaylistEntry(v, usedIds)).filter(Boolean).map((v) => ({
              ...v,
              folderId: v.folderId && folderSet.has(v.folderId) ? v.folderId : '',
            }));
            playlist.activeId = saved.activeId && playlist.videos.some((v) => v.id === saved.activeId)
              ? saved.activeId
              : (playlist.videos[0]?.id || '');
          }
          if (Number.isFinite(saved?.speed) && saved.speed > 0) state.speed = saved.speed;
          if (typeof saved?.withFrame === 'boolean') state.withFrame = saved.withFrame;
          if (saved?.subView === 'videos' || saved?.subView === 'cues' || saved?.subView === 'outline' || saved?.subView === 'files') {
            state.subView = saved.subView;
          }
        }
      } catch {}
    }

    // 向下兼容既有老项目 .study/source.json 与 .study/recent.json（仅只读迁移进应用内缓存，绝不反写用户目录）
    if (!loadedFromCache && !playlist.videos.length && nextRoot && window.myIDE?.fs?.readFile) {
      const legacyItems = [];
      let legacyActiveKey = '';
      try {
        const srcRes = await window.myIDE.fs.readFile(joinPath(nextRoot, '.study/source.json'), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
        if (srcRes && typeof srcRes.content === 'string') {
          const s = JSON.parse(srcRes.content);
          const item = {
            mode: s.mode,
            sourcePath: s.sourcePath || s.path,
            biliUrl: s.biliUrl || s.url,
            title: s.title,
            duration: s.duration,
            currentTime: s.currentTime ?? s.lastTime,
            biliLanguage: s.biliLanguage,
            biliLanguages: s.biliLanguages,
            courseDir: s.courseDir,
          };
          legacyActiveKey = videoMatchKey(item);
          if (legacyActiveKey) legacyItems.push(item);
        }
      } catch {}
      try {
        const recRes = await window.myIDE.fs.readFile(joinPath(nextRoot, '.study/recent.json'), 'utf8');
        if (seq !== projectLoadSeq || revAtStart !== stateRevision) return;
        if (recRes && typeof recRes.content === 'string') {
          const recList = JSON.parse(recRes.content);
          if (Array.isArray(recList)) {
            for (const r of recList) {
              const k = videoMatchKey(r);
              if (k && !legacyItems.some((x) => videoMatchKey(x) === k)) {
                legacyItems.push(r);
              }
            }
          }
        }
      } catch {}
      if (legacyItems.length) {
        const usedIds = new Set();
        playlist.videos = legacyItems.map((it) => normalizePlaylistEntry(it, usedIds)).filter(Boolean);
        const matched = legacyActiveKey ? playlist.videos.find((v) => videoMatchKey(v) === legacyActiveKey) : null;
        playlist.activeId = matched ? matched.id : (playlist.videos[0]?.id || '');
        if (playlist.videos.length) {
          await persistPlaylistCache(nextRoot);
        }
      }
    }

    scopeInitialized = true;
    if (nextRoot) {
      void ensureFileDirLoaded(nextRoot);
    }
    hydrateMissingBiliMeta(playlist.videos);
    const activeEntry = activePlaylistVideo();
    if (activeEntry) {
      // 从缓存/项目恢复学习台一律以暂停态进入：上次退出残留的播放态不得在打开时自动续播。
      state.paused = true;
      await activateVideoDescriptor(activeEntry, { pause: true, deferBiliLoad: !visible && !centerStageMode && !popoutMode });
      return;
    }

    syncUi();
    renderSubList();
    syncBiliPolling();
    scheduleDockSync();
    notify();
  }

  function onProjectChange() {
    if (window.App?.getSpaceMode?.() === 'dev') return;
    return loadScopePlaylist();
  }

  async function flushPersistence() {
    if (scopeSwitching) return;
    const scope = activePersistenceScope();
    syncActiveIntoPlaylist({ touch: false });
    saveLocalMeta(scope);
    await persistPlaylistCache(scope);
  }

  async function onStudyScopeChange(nextRoot) {
    const normalized = normalizeRootDir(nextRoot || '');
    const scopeChanged = normPath(normalized) !== normPath(loadedScopeRoot);
    if (scopeChanged) {
      clearInterval(biliPollTimer);
      biliPollTimer = null;
      stateRevision++;
      const switchSeq = ++projectLoadSeq;
      scopeSwitching = true;
      try {
        if (scopeInitialized && loadedScopeRoot !== '') {
          syncActiveIntoPlaylist({ touch: false });
          await persistPlaylistCache(loadedScopeRoot);
        }
        if (switchSeq !== projectLoadSeq) return;
        activeFileLoadSeq++;
        lastHandledFileKey = '';
        lastHandledStudySig = '';
        applyBoundNoteState('', [], '');
        lastBoundVideos = [];
        biliActivated = false;
        playlist.activeId = '';
        playlist.videos = [];
        resetCurrentPlayerState({ clearPlaylistSelection: true });
        loadedScopeRoot = normalized;
        studyScopeOverride = normalized;
        fileTreeCache.clear();
        fileTreeExpanded.clear();
        fileTreeLoading.clear();
        fileTreeErrors.clear();
        fileTreeSelectedPath = '';
        fileTreeLoadSeq++;
        if (normalized) {
          await ensureFileDirLoaded(normalized, { force: true });
          if (switchSeq !== projectLoadSeq) return;
        }
      } finally {
        if (switchSeq === projectLoadSeq) scopeSwitching = false;
      }
      await loadScopePlaylist({ skipPrevFlush: true });
      return;
    }

    studyScopeOverride = normalized;
    fileTreeCache.clear();
    fileTreeExpanded.clear();
    fileTreeLoading.clear();
    fileTreeErrors.clear();
    fileTreeSelectedPath = '';
    fileTreeLoadSeq++;
    if (normalized) {
      await ensureFileDirLoaded(normalized, { force: true });
    }
    if (scopeInitialized) {
      syncUi();
      renderSubList();
      scheduleDockSync();
      notify();
      return;
    }
    await loadScopePlaylist();
  }

  async function onActiveFileChange(tab, { force = false } = {}) {
    if (!force && isStudyHidden()) {
      pendingActiveTab = tab || null;
      hasPendingActiveTab = true;
      return { ok: true, deferred: true };
    }
    if (!tab || !tab.path || /^remote:\/\//i.test(tab.path) || tab.reader || tab.mode === 'error') {
      return { ok: false, skipped: true };
    }
    const isMd = isMarkdownFilePath(tab.path);
    if (isMd && tab.content === null && tab.mode === null) {
      return { ok: false, loading: true };
    }

    const fileSeq = ++activeFileLoadSeq;
    const fileKey = normPath(tab.path);

    if (isMd) {
      let mdText = typeof tab.content === 'string' ? tab.content : null;
      if (mdText === null && window.myIDE?.fs?.readFile) {
        try {
          const r = await window.myIDE.fs.readFile(tab.path, 'utf8');
          if (fileSeq !== activeFileLoadSeq) return { ok: false, stale: true };
          if (r && typeof r.content === 'string') mdText = r.content;
        } catch {}
      }
      if (mdText === null) mdText = '';

      const parsed = parseStudyYaml(mdText);
      if (parsed.videos.length) {
        const samePathAndSig = fileKey === lastHandledFileKey && parsed.studySig === lastHandledStudySig;
        if (samePathAndSig) return { ok: true, deduped: true };

        const pathChanged = fileKey !== lastHandledFileKey;
        const prevActiveTarget = boundNoteVideos.find((v) => v.id === boundNoteActiveId) || null;
        lastHandledFileKey = fileKey;
        lastHandledStudySig = parsed.studySig;
        applyBoundNoteState(tab.path, parsed.videos, parsed.active);

        const target = parsed.videos.find((v) => v.id === parsed.active) || parsed.videos[0];
        const curKey = videoMatchKey(buildCurrentVideoDescriptor());
        const targetKey = videoMatchKey(target);
        const targetChanged = pathChanged
          ? (targetKey !== curKey)
          : (targetKey !== curKey && targetKey !== videoMatchKey(prevActiveTarget));

        if (targetChanged) {
          return activateVideoDescriptor(target, { pause: true, deferBiliLoad: !visible && !centerStageMode && !popoutMode });
        }
        syncUi();
        notify();
        return { ok: true, bound: true, restored: false };
      }

      // 普通无 study: Frontmatter 的 .md 文件：严禁清空或打断当前正在学的视频
      if (fileKey === lastHandledFileKey && lastHandledStudySig === '') {
        return { ok: true, deduped: true };
      }
      lastHandledFileKey = fileKey;
      lastHandledStudySig = '';
      applyBoundNoteState(tab.path, [], '');
      syncUi();
      notify();
      return { ok: true, unbound: true };
    }

    if (fileKey === lastHandledFileKey && lastHandledStudySig === '') {
      return { ok: true, deduped: true };
    }
    lastHandledFileKey = fileKey;
    lastHandledStudySig = '';
    applyBoundNoteState('', [], '');
    syncUi();
    notify();
    return { ok: true, unbound: true };
  }

  /* ---------- 专题视频清单增删改查 ---------- */
  async function addVideosToPlaylist(rawItems, { activateMode = 'auto', folderId = '', activateBili = false } = {}) {
    const list = Array.isArray(rawItems) ? rawItems : [rawItems];
    if (!list.length) return { ok: false, added: 0, videos: [] };

    const hadActive = hasCurrentVideo();
    syncActiveIntoPlaylist({ touch: false });

    const validTargetFolder = folderId && playlist.folders.some((f) => f.id === String(folderId).trim().toLowerCase())
      ? String(folderId).trim().toLowerCase()
      : '';
    const folderIds = new Set(playlist.folders.map((f) => f.id));
    const usedIds = new Set(playlist.videos.map((v) => v.id));
    const added = [];
    const touched = [];

    for (const raw of list) {
      const normalized = normalizePlaylistEntry(raw, usedIds);
      if (!normalized) continue;
      if (validTargetFolder) normalized.folderId = validTargetFolder;
      else if (normalized.folderId && !folderIds.has(normalized.folderId)) normalized.folderId = '';
      const key = videoMatchKey(normalized);
      const existing = key ? playlist.videos.find((v) => videoMatchKey(v) === key) : null;
      if (existing) {
        if (raw.title && (!existing.title || isRawBiliTitle(existing.title, existing.url))) existing.title = normalized.title;
        if (normalized.cover && !existing.cover) existing.cover = normalized.cover;
        if (normalized.duration > 0 && !existing.duration) existing.duration = normalized.duration;
        if (validTargetFolder && !existing.folderId) existing.folderId = validTargetFolder;
        touched.push(existing);
      } else {
        usedIds.add(normalized.id);
        playlist.videos.push(normalized);
        added.push(normalized);
        touched.push(normalized);
      }
    }

    if (validTargetFolder) {
      const folder = playlist.folders.find((f) => f.id === validTargetFolder);
      if (folder && folder.collapsed) folder.collapsed = false;
    }

    if (!touched.length) {
      return { ok: false, added: 0, videos: [] };
    }

    await persistPlaylistCache();
    if (added.length) hydrateMissingBiliMeta(added);

    let targetToActivate = null;
    if (activateMode === 'first') {
      targetToActivate = added[0] || touched[0];
    } else if (activateMode === 'auto') {
      if (list.length === 1) {
        targetToActivate = touched[0];
      } else if (!hadActive) {
        targetToActivate = added[0] || touched[0];
      }
    }

    if (targetToActivate) {
      await activateVideoDescriptor(targetToActivate, { pause: true, activateBili: activateBili === true });
    } else {
      syncUi();
      renderSubList();
      notify();
    }

    if (added.length > 1) {
      setStatus(`已按文件名排序添加 ${added.length} 个视频`);
    } else if (added.length === 1) {
      setStatus(`已加入清单：${added[0].id.toUpperCase()} · ${added[0].title}`);
    } else if (targetToActivate) {
      setStatus(`已定位：${targetToActivate.id.toUpperCase()} · ${targetToActivate.title}`);
    }
    return {
      ok: true,
      added: added.length,
      total: playlist.videos.length,
      activeId: playlist.activeId,
      videos: added.map((v) => ({ ...v })),
    };
  }

  async function switchVideo(videoId, { seekTo = undefined, pause = undefined, skipPersist = false, forceReload = false, userInitiated = false, explicitSeek = false } = {}) {
    const targetId = String(videoId || '').trim().toLowerCase();
    if (!targetId) return { ok: false, error: '无效的视频编号' };

    if (!skipPersist) {
      syncActiveIntoPlaylist({ touch: false });
      await persistPlaylistCache();
    }

    const inPlaylist = playlist.videos.find((v) => v.id.toLowerCase() === targetId);
    if (inPlaylist) {
      playlist.activeId = inPlaylist.id;
      const res = await activateVideoDescriptor(inPlaylist, { seekTo, pause: pause !== undefined ? pause : true, forceReload, userInitiated, explicitSeek });
      if (res.ok) setStatus(`已切播 ${inPlaylist.id.toUpperCase()} · ${inPlaylist.title}`);
      return res;
    }

    // 兼容老笔记 Frontmatter 绑定视频
    const pool = boundNoteVideos.length ? boundNoteVideos : lastBoundVideos;
    const bound = pool.find((v) => v.id.toLowerCase() === targetId);
    if (bound) {
      boundNoteActiveId = bound.id;
      const res = await activateVideoDescriptor(bound, { seekTo, pause: pause !== undefined ? pause : true, forceReload, userInitiated, explicitSeek });
      if (res.ok) setStatus(`已切换至 ${bound.id.toUpperCase()} · ${bound.title}`);
      return res;
    }

    setStatus(`未找到视频 ${targetId.toUpperCase()}`);
    return { ok: false, error: `未找到视频 ${targetId}` };
  }

  async function renameVideo(videoId, nextTitle) {
    const targetId = String(videoId || '').trim().toLowerCase();
    const clean = String(nextTitle || '').trim();
    editingVideoId = '';
    const target = playlist.videos.find((v) => v.id.toLowerCase() === targetId);
    if (!target) {
      renderSubList();
      return { ok: false, error: '未找到视频' };
    }
    if (!clean) {
      renderSubList();
      return { ok: false, empty: true };
    }
    target.title = clean;
    if (activeVideoId() === target.id) {
      state.title = clean;
    }
    await persistPlaylistCache();
    syncUi();
    renderSubList();
    setStatus(`已重命名 ${target.id.toUpperCase()}`);
    notify();
    return { ok: true, id: target.id, title: clean };
  }

  async function removeVideo(videoId) {
    const targetId = String(videoId || '').trim().toLowerCase();
    const idx = playlist.videos.findIndex((v) => v.id.toLowerCase() === targetId);
    if (idx < 0) return { ok: false, error: '未找到视频' };

    clearUndoState();
    const target = playlist.videos[idx];
    const wasActive = activeVideoId() === target.id;
    if (wasActive) {
      syncActiveIntoPlaylist({ touch: false });
    }

    const cuesSnapshot = wasActive ? state.cues.map((c) => ({ ...c })) : [];
    const outlineSnapshot = wasActive ? state.outline.map((o) => ({ ...o })) : [];
    playlist.videos.splice(idx, 1);

    lastRemovedUndo = {
      video: { ...target },
      index: idx,
      wasActive,
      cues: cuesSnapshot,
      outline: outlineSnapshot,
      scopeRoot: projectRoot(),
    };

    if (wasActive) {
      biliActivated = false;
      void stopBiliPlaybackNow();
      const nextItem = playlist.videos[idx] || playlist.videos[idx - 1] || null;
      if (nextItem) {
        playlist.activeId = nextItem.id;
        await activateVideoDescriptor(nextItem, { pause: true });
      } else {
        resetCurrentPlayerState({ clearPlaylistSelection: true });
        await persistPlaylistCache();
        syncUi();
        renderSubList();
        notify();
      }
    } else {
      await persistPlaylistCache();
      syncUi();
      renderSubList();
      notify();
    }

    if (undoBtnEl) undoBtnEl.classList.remove('hidden');
    setStatus(`已移除：${target.title}`, { keepUndo: true });
    undoTimer = setTimeout(() => {
      const staleUndo = lastRemovedUndo;
      clearUndoState();
      if (staleUndo && !playlist.videos.some((v) => v.id === staleUndo.video.id)) {
        void deleteCacheFile(transcriptCacheRel(staleUndo.video.id), staleUndo.scopeRoot);
        void deleteCacheFile(outlineCacheRel(staleUndo.video.id), staleUndo.scopeRoot);
      }
      if (statusEl && statusEl.textContent?.startsWith('已移除：')) {
        setStatus('就绪');
      }
    }, 8000);

    return { ok: true, removedId: target.id, remaining: playlist.videos.length };
  }

  async function undoRemoveVideo() {
    const rec = lastRemovedUndo;
    if (!rec) return { ok: false };
    clearUndoState();
    const insertAt = Math.max(0, Math.min(playlist.videos.length, rec.index));
    if (!playlist.videos.some((v) => v.id === rec.video.id)) {
      playlist.videos.splice(insertAt, 0, { ...rec.video });
    }
    if (rec.cues?.length) {
      await persistTranscriptCache(rec.video.id, rec.cues, rec.video.subtitleSource, rec.video.title, rec.scopeRoot);
    }
    if (rec.outline?.length) {
      await persistOutlineFile(rec.outline, 'ai', rec.video.id, rec.scopeRoot);
    }
    await persistPlaylistCache(rec.scopeRoot);
    if (rec.wasActive || playlist.videos.length === 1) {
      await switchVideo(rec.video.id, { pause: true, skipPersist: true });
    } else {
      syncUi();
      renderSubList();
      notify();
    }
    setStatus(`已撤销移除：${rec.video.title}`);
    return { ok: true, id: rec.video.id };
  }

  async function createVideoFolder(rawName) {
    let name = typeof rawName === 'string' ? rawName.trim() : '';
    if (rawName === undefined) {
      const scopeAtStart = loadedScopeRoot;
      const seqAtStart = projectLoadSeq;
      const revAtStart = stateRevision;
      const prompted = await window.Modal?.prompt?.('新建视频文件夹', '用于分组管理学习清单中的视频', '', { placeholder: '输入文件夹名称' });
      if (seqAtStart !== projectLoadSeq || loadedScopeRoot !== scopeAtStart || revAtStart !== stateRevision) {
        return { ok: false, stale: true };
      }
      if (prompted == null) return { ok: false, cancelled: true };
      name = String(prompted).trim();
    }
    if (!name) return { ok: false, error: '文件夹名称不能为空' };
    const folder = {
      id: nextFolderId(playlist.folders),
      name,
      collapsed: false,
      createdAt: new Date().toISOString(),
    };
    playlist.folders.push(folder);
    await persistPlaylistCache();
    if (state.subView !== 'videos') setSubView('videos');
    else { syncUi(); renderSubList(); }
    notify();
    return { ok: true, folder: { ...folder } };
  }

  async function renameVideoFolder(folderId, nextName) {
    const targetId = String(folderId || '').trim().toLowerCase();
    const clean = String(nextName || '').trim();
    editingFolderId = '';
    const folder = playlist.folders.find((f) => f.id === targetId);
    if (!folder) {
      renderSubList();
      return { ok: false, error: '未找到文件夹' };
    }
    if (!clean) {
      renderSubList();
      return { ok: false, error: '名称不能为空' };
    }
    folder.name = clean;
    await persistPlaylistCache();
    syncUi();
    renderSubList();
    notify();
    return { ok: true, folder: { ...folder } };
  }

  async function deleteVideoFolder(folderId, { skipConfirm = false } = {}) {
    const targetId = String(folderId || '').trim().toLowerCase();
    const initialIdx = playlist.folders.findIndex((f) => f.id === targetId);
    if (initialIdx < 0) return { ok: false, error: '未找到文件夹' };
    const folder = playlist.folders[initialIdx];
    const initialMemberCount = playlist.videos.filter((v) => v.folderId === targetId).length;
    if (!skipConfirm && typeof window.Modal?.confirm === 'function') {
      const scopeAtStart = loadedScopeRoot;
      const seqAtStart = projectLoadSeq;
      const revAtStart = stateRevision;
      const msg = initialMemberCount > 0
        ? `删除文件夹「${folder.name}」？其中的 ${initialMemberCount} 个视频会移回根目录，不会被删除。`
        : `删除空文件夹「${folder.name}」？`;
      const ok = await window.Modal.confirm('删除视频文件夹', msg, '删除');
      if (seqAtStart !== projectLoadSeq || loadedScopeRoot !== scopeAtStart || revAtStart !== stateRevision) {
        return { ok: false, stale: true };
      }
      if (!ok) return { ok: false, cancelled: true };
    }
    const idx = playlist.folders.findIndex((f) => f.id === targetId);
    if (idx < 0) return { ok: false, error: '未找到文件夹' };
    let movedToRoot = 0;
    playlist.folders.splice(idx, 1);
    for (const v of playlist.videos) {
      if (v.folderId === targetId) {
        v.folderId = '';
        movedToRoot++;
      }
    }
    await persistPlaylistCache();
    syncUi();
    renderSubList();
    notify();
    return { ok: true, removedId: targetId, movedToRoot };
  }

  async function moveVideoToFolder(videoId, folderId = '') {
    const vId = String(videoId || '').trim().toLowerCase();
    const fId = String(folderId || '').trim().toLowerCase();
    const video = playlist.videos.find((v) => v.id === vId);
    if (!video) return { ok: false, error: '未找到视频' };
    const targetFolder = fId ? playlist.folders.find((f) => f.id === fId) : null;
    if (fId && !targetFolder) return { ok: false, error: '未找到目标文件夹' };
    const nextFolderId = targetFolder ? targetFolder.id : '';
    if (video.folderId === nextFolderId) return { ok: true, video: { ...video } };
    video.folderId = nextFolderId;
    if (targetFolder && targetFolder.collapsed) targetFolder.collapsed = false;
    await persistPlaylistCache();
    syncUi();
    renderSubList();
    notify();
    return { ok: true, video: { ...video }, folderId: nextFolderId };
  }

  async function toggleVideoFolder(folderId, forceCollapsed) {
    const targetId = String(folderId || '').trim().toLowerCase();
    const folder = playlist.folders.find((f) => f.id === targetId);
    if (!folder) return { ok: false };
    folder.collapsed = typeof forceCollapsed === 'boolean' ? forceCollapsed : !folder.collapsed;
    await persistPlaylistCache();
    renderSubList();
    notify();
    return { ok: true, collapsed: folder.collapsed };
  }

  function closeAddVideoModal() {
    if (addModalBox && addModalBox.isConnected) {
      const stack = window.Modal?.stack;
      if (Array.isArray(stack) && stack.at(-1) === addModalBox) {
        window.Modal.hide();
      } else {
        if (Array.isArray(stack)) {
          const stackIdx = stack.indexOf(addModalBox);
          if (stackIdx >= 0) stack.splice(stackIdx, 1);
          if (!stack.length) document.getElementById('modal-mask')?.classList.add('hidden');
        }
        addModalBox.remove();
        addModalBox.onModalHide?.();
      }
      return { ok: true, addBarOpen: false };
    }
    addBarOpen = false;
    addModalBox = null;
    addInputEl = null;
    addFolderSelectEl = null;
    addGoBtn = null;
    addLocalBtn = null;
    addBiliSyncBtn = null;
    syncUi();
    return { ok: true, addBarOpen: false };
  }

  function openAddVideoModal({ folderId = '' } = {}) {
    if (typeof document === 'undefined' || !window.Modal?.show) return { ok: false, error: '弹窗不可用' };
    if (addModalBox && addModalBox.isConnected) {
      if (addFolderSelectEl) addFolderSelectEl.value = folderId && playlist.folders.some((f) => f.id === folderId) ? folderId : '';
      try { addInputEl?.focus?.(); addInputEl?.select?.(); } catch {}
      return { ok: true, addBarOpen: true };
    }
    const targetFolder = folderId && playlist.folders.some((f) => f.id === folderId) ? folderId : '';
    const box = document.createElement('div');
    box.id = 'study-add-modal';
    box.className = 'm-box study-add-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '添加视频');
    box.innerHTML = `
      <div class="study-add-modal-head">
        <div class="study-modal-title-group">
          <span class="study-modal-ic" aria-hidden="true">${SVG.video}</span>
          <h3>添加视频</h3>
        </div>
        <button type="button" class="study-ic-btn" id="study-add-close" title="关闭 (Esc)" aria-label="关闭">${SVG.clear}</button>
      </div>
      <div class="study-add-modal-body">
        <div class="study-add-input-row">
          <input type="text" class="study-url-input" id="study-add-input" spellcheck="false" autocomplete="off" placeholder="粘贴 B 站链接 / BV 号，或输关键词找视频…" aria-label="添加视频链接、关键词或本地路径">
          <button type="button" class="study-mini-btn accent" id="study-add-go" title="添加或搜索 (Enter)">添加</button>
        </div>
        <div class="study-add-folder-row">
          <label for="study-add-folder">保存到文件夹</label>
          <select id="study-add-folder" class="study-select" aria-label="保存到文件夹"></select>
        </div>
        <div class="study-add-acts">
          <button type="button" class="study-mini-btn" id="study-add-local">${SVG.folder}<span>本地视频</span></button>
          <button type="button" class="study-mini-btn" id="study-add-browse" title="打开浏览器去 B 站搜索并挑选视频">${SVG.search}<span>去 B 站找</span></button>
          <button type="button" class="study-mini-btn" id="study-add-bili-sync">${SVG.sync}<span>同步 B 站</span></button>
        </div>
      </div>
    `;
    const folderSelInit = box.querySelector('#study-add-folder');
    if (folderSelInit) {
      const rootOpt = document.createElement('option');
      rootOpt.value = '';
      rootOpt.textContent = '根目录';
      folderSelInit.appendChild(rootOpt);
      for (const f of playlist.folders) {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.name;
        if (f.id === targetFolder) opt.selected = true;
        folderSelInit.appendChild(opt);
      }
    }
    addModalBox = box;
    addBarOpen = true;
    box.onModalHide = () => {
      if (addModalBox === box) {
        addModalBox = null;
        addInputEl = null;
        addFolderSelectEl = null;
        addGoBtn = null;
        addLocalBtn = null;
        addBiliSyncBtn = null;
      }
      addBarOpen = false;
      syncUi();
      scheduleDockSync();
    };
    window.Modal.show(box);
    addInputEl = box.querySelector('#study-add-input');
    addFolderSelectEl = box.querySelector('#study-add-folder');
    addGoBtn = box.querySelector('#study-add-go');
    addLocalBtn = box.querySelector('#study-add-local');
    addBiliSyncBtn = box.querySelector('#study-add-bili-sync');
    const closeBtn = box.querySelector('#study-add-close');
    const browseBtn = box.querySelector('#study-add-browse');
    const selectedFolderId = () => String(addFolderSelectEl?.value || '').trim().toLowerCase();

    if (closeBtn) closeBtn.onclick = () => { closeAddVideoModal(); };
    const submitAddInput = () => {
      const val = addInputEl?.value || '';
      const fId = selectedFolderId();
      void openVideoInput(val, { folderId: fId });
    };
    if (addGoBtn) addGoBtn.onclick = submitAddInput;
    if (addInputEl) {
      addInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          submitAddInput();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeAddVideoModal();
        }
      });
    }
    if (addLocalBtn) addLocalBtn.onclick = () => { const fId = selectedFolderId(); closeAddVideoModal(); void importLocalVideo(undefined, { folderId: fId }); };
    if (browseBtn) browseBtn.onclick = () => { const kw = addInputEl?.value || ''; closeAddVideoModal(); void browseBilibiliToPick(kw); };
    if (addBiliSyncBtn) addBiliSyncBtn.onclick = () => { const fId = selectedFolderId(); closeAddVideoModal(); void syncFromBilibili({ folderId: fId }); };
    syncUi();
    scheduleDockSync();
    try { addInputEl?.focus?.(); addInputEl?.select?.(); } catch {}
    return { ok: true, addBarOpen: true };
  }

  function toggleAddBar(force) {
    const next = typeof force === 'boolean' ? force : !addBarOpen;
    if (next) return openAddVideoModal();
    return closeAddVideoModal();
  }

  /* ---------- 小窗停靠（Mini-Dock）、中栏分屏与独立置顶副屏 ---------- */
  function isBrowserMainActive() {
    return window.App?.getTool?.() === 'browser';
  }

  function isStudyHostSpaceAllowed() {
    if (typeof window.App?.getSpaceMode === 'function') {
      // 宿主启用空间体系后，仅学习空间允许渲染学习面板与挂载小窗/中栏视频
      return window.App.getSpaceMode() === 'study';
    }
    const appSpace = typeof document !== 'undefined' ? document.body?.dataset?.appSpace : undefined;
    return appSpace !== 'bookshelf' && appSpace !== 'browser' && appSpace !== 'dev';
  }

  function isCenterAreaAvailable() {
    if (typeof document === 'undefined') return false;
    if (!isStudyHostSpaceAllowed()) return false;
    if (document.body.classList.contains('editor-collapsed')) return false;
    const tool = window.App?.getTool?.();
    if (['browser', 'db', 'remote', 'clipboard', 'launch', 'quick-launch', 'bookshelf'].includes(tool)) {
      return false;
    }
    if (document.querySelector('#browser-panel:not(.hidden), #db-panel:not(.hidden), #remote-main:not(.hidden), #clipboard-main:not(.hidden), #launch-main:not(.hidden)')) {
      return false;
    }
    return true;
  }

  function activeDockSlotEl() {
    return centerStageMode ? centerSlotEl : biliMiniSlotEl;
  }

  function collectThemeVars() {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function' || !document.body) return {};
    const keys = ['--bg-title', '--bg-panel', '--bg-hover', '--text', '--text-bright', '--text-dim', '--accent', '--on-accent', '--red', '--border-pane'];
    const out = {};
    try {
      const cs = getComputedStyle(document.body);
      for (const k of keys) {
        const val = cs.getPropertyValue(k)?.trim?.();
        if (val) out[k] = val;
      }
    } catch {}
    return out;
  }

  function applyCenterHeight(pxOrNull, { persist = false } = {}) {
    const contentEl = typeof document !== 'undefined' ? document.getElementById('content') : null;
    const contentH = contentEl?.getBoundingClientRect?.()?.height || 0;
    const fallbackH = typeof window !== 'undefined' ? (window.innerHeight || 720) : 720;
    const refH = contentH > 0 ? contentH : fallbackH;
    const minH = 180;
    const maxH = Math.max(minH, Math.round(refH * 0.75));
    if (pxOrNull === null || pxOrNull === '' || pxOrNull === undefined) {
      centerHeightPx = 0;
      if (centerStageEl) centerStageEl.style.height = '';
      if (persist) {
        try { localStorage.removeItem(CENTER_HEIGHT_LS_KEY); } catch {}
      }
      return 0;
    }
    const raw = Number(pxOrNull);
    if (!Number.isFinite(raw)) return centerHeightPx;
    const clamped = Math.round(Math.max(minH, Math.min(maxH, raw)));
    centerHeightPx = clamped;
    if (centerStageEl) centerStageEl.style.height = `${clamped}px`;
    if (persist) {
      try { localStorage.setItem(CENTER_HEIGHT_LS_KEY, String(clamped)); } catch {}
    }
    return clamped;
  }

  function isFocusInVideoArea(target = typeof document !== 'undefined' ? document.activeElement : null) {
    if (!target || typeof target !== 'object') return false;
    if (isTextEditingTarget(target)) return false;
    if (centerStageEl && centerStageEl.contains(target)) return true;
    if (playerBarEl && playerBarEl.contains(target)) return true;
    if (videoEl && (target === videoEl || videoEl.contains?.(target))) return true;
    if (videoWrapEl && videoWrapEl.contains(target)) return true;
    if (biliMiniSlotEl && biliMiniSlotEl.contains(target)) return true;
    if (biliCardEl && biliCardEl.contains(target)) return true;
    return false;
  }

  function syncPlayerBarPlacement() {
    if (!playerBarEl) return;
    if (centerStageMode && centerStageEl) {
      if (playerBarEl.parentElement !== centerStageEl) {
        centerStageEl.appendChild(playerBarEl);
      }
      if (actionStripEl && actionStripEl.parentElement !== centerStageEl) {
        centerStageEl.appendChild(actionStripEl);
      }
      centerStageEl.classList.add('has-player-bar');
      if (studyStageEl) {
        studyStageEl.classList.add('is-center-docked');
        studyStageEl.classList.remove('is-popout-docked');
      }
    } else {
      if (mediaCardEl && playerBarEl.parentElement !== mediaCardEl) {
        mediaCardEl.appendChild(playerBarEl);
      }
      if (studyStageEl) {
        if (actionStripEl && actionStripEl.parentElement !== studyStageEl) {
          studyStageEl.appendChild(actionStripEl);
        }
        studyStageEl.classList.remove('is-center-docked');
        studyStageEl.classList.toggle('is-popout-docked', !!popoutMode);
      }
      if (centerStageEl) centerStageEl.classList.remove('has-player-bar');
    }
    if (popoutBarEl) {
      popoutBarEl.classList.toggle('hidden', !popoutMode);
    }
  }

  function rectsOverlap(a, b) {
    if (!a || !b) return false;
    if (!Number.isFinite(a.width) || !Number.isFinite(a.height) || !Number.isFinite(b.width) || !Number.isFinite(b.height)) {
      return false;
    }
    if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function hasBlockingOverlay({ targetSlot = activeDockSlotEl(), ignoreSidebarCollapsed = false } = {}) {
    if (typeof document === 'undefined') return true;
    if (document.body.classList.contains('col-resizing')) return true;
    if (!ignoreSidebarCollapsed && document.body.classList.contains('sidebar-collapsed')) return true;
    for (const sel of ALWAYS_BLOCKING_SELECTORS) {
      try { if (document.querySelector(sel)) return true; } catch {}
    }
    const slotRect = targetSlot?.getBoundingClientRect?.();
    for (const sel of LOCAL_OVERLAY_SELECTORS) {
      try {
        const nodes = document.querySelectorAll(sel);
        for (const el of nodes) {
          const r = el.getBoundingClientRect?.();
          if (rectsOverlap(r, slotRect)) return true;
        }
      } catch {}
    }
    return false;
  }

  function shouldMountMiniDock({ ignoreSlotHidden = false } = {}) {
    if (popoutMode) return false;
    if (!isStudyHostSpaceAllowed()) return false;
    if (state.mode !== 'bilibili') return false;
    if (!biliActivated) return false;
    const hasBiliTarget = !!(state.biliUrl || biliConnState === 'linked' || biliConnState === 'paused' || biliConnState === 'no-video');
    if (!hasBiliTarget) return false;
    if (centerStageMode) {
      if (!isCenterAreaAvailable()) return false;
      if (hasBlockingOverlay({ targetSlot: centerSlotEl, ignoreSidebarCollapsed: true })) return false;
      return !!(centerStageEl && !centerStageEl.classList.contains('hidden') && centerSlotEl && centerStageEl.isConnected);
    }
    if (!visible) return false;
    if (state.biliDock !== 'mini') return false;
    if (hasBlockingOverlay({ targetSlot: biliMiniSlotEl })) return false;
    return !!(rootEl && rootEl.isConnected && biliMiniSlotEl && (ignoreSlotHidden || !biliMiniSlotEl.classList.contains('hidden')));
  }

  async function hideDockNow({ force = false } = {}) {
    lastDockRectKey = '';
    lastDockTargetKey = '';
    if (!force && !biliDockMounted) return;
    biliDockMountSeq++;
    biliDockMounted = false;
    try { await window.myIDE?.study?.biliDockHide?.(); } catch {}
  }

  async function stopBiliPlaybackNow() {
    biliDockMountSeq++;
    lastDockRectKey = '';
    lastDockTargetKey = '';
    biliDockMounted = false;
    biliActivated = false;
    biliConnState = 'idle';
    if (window.myIDE?.study?.biliStop) {
      try { await window.myIDE.study.biliStop(); } catch {}
      return;
    }
    try { await window.myIDE?.study?.biliSeek?.(state.currentTime || 0, true); } catch {}
    try { await window.myIDE?.study?.biliDockHide?.(); } catch {}
  }

  async function activateBiliPlayback({ explicitSeek = false } = {}) {
    if (state.mode !== 'bilibili' || !state.biliUrl) return { ok: false, error: '当前没有可播放的 B 站视频' };
    biliActivated = true;
    biliConnState = 'idle';
    syncUi();
    syncBiliPolling({ skipImmediate: true });
    if (popoutMode) {
      const r = await setPopoutMode(true);
      notify();
      return r;
    }
    await syncDockNow({ forceNavigate: true, explicitSeek });
    notify();
    return { ok: true, biliActivated: true, biliDockMounted };
  }

  async function syncDockNow({ forceNavigate = false, explicitSeek = false } = {}) {
    if (dockSyncInFlight) {
      dockSyncDirty = true;
      if (forceNavigate) dockForceNavigateNext = true;
      if (explicitSeek) dockExplicitSeekNext = true;
      return;
    }
    dockSyncInFlight = true;
    const doForceNavigate = !!forceNavigate || dockForceNavigateNext;
    const doExplicitSeek = !!explicitSeek || dockExplicitSeekNext;
    dockForceNavigateNext = false;
    dockExplicitSeekNext = false;
    try {
      if (!shouldMountMiniDock()) {
        dockRectRetryCount = 0;
        await hideDockNow();
        return;
      }
      const slotEl = activeDockSlotEl();
      const r = slotEl?.getBoundingClientRect?.();
      const rect = r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
      if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 40 || rect.height < 30) {
        await hideDockNow();
        if (dockRectRetryCount < 2) {
          dockRectRetryCount++;
          dockSyncDirty = true;
          if (doForceNavigate) dockForceNavigateNext = true;
          if (doExplicitSeek) dockExplicitSeekNext = true;
        }
        return;
      }
      dockRectRetryCount = 0;
      const prefix = centerStageMode ? 'center:' : 'mini:';
      const targetKey = biliVideoKey(state.biliUrl) || state.biliUrl || '';
      const rectKey = `${prefix}${targetKey}|${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`;
      if (!biliDockMounted || targetKey !== lastDockTargetKey || doForceNavigate) {
        const mountSeq = ++biliDockMountSeq;
        const mountOpts = {
          ...(doForceNavigate ? { forceNavigate: true } : {}),
          ...(doExplicitSeek ? { explicitSeek: true } : {}),
        };
        const res = await window.myIDE?.study?.biliDockMount?.(rect, state.biliUrl || undefined, state.currentTime || 0, mountOpts);
        // 异步挂载返回后再次核对空间与可见条件，防止期间切到阅读/浏览器空间留下孤立视图
        if (mountSeq !== biliDockMountSeq || !shouldMountMiniDock() || !isStudyHostSpaceAllowed()) {
          if (res?.ok || biliDockMounted) {
            await hideDockNow({ force: true });
          }
          return;
        }
        if (res?.ok) {
          biliDockMounted = true;
          lastDockTargetKey = targetKey;
          lastDockRectKey = rectKey;
          if (biliMiniHintEl) biliMiniHintEl.classList.add('hidden');
        } else if (biliMiniHintEl) {
          biliMiniHintEl.classList.remove('hidden');
        }
      } else if (rectKey !== lastDockRectKey) {
        lastDockRectKey = rectKey;
        const res = await window.myIDE?.study?.biliDockBounds?.(rect);
        if (res && !res.ok) biliDockMounted = false;
      }
    } finally {
      dockSyncInFlight = false;
      if (dockSyncDirty) {
        dockSyncDirty = false;
        scheduleDockSync();
      }
    }
  }

  function scheduleDockSync() {
    if (dockSyncRaf) cancelAnimationFrame(dockSyncRaf);
    dockSyncRaf = requestAnimationFrame(() => {
      dockSyncRaf = null;
      void syncDockNow();
    });
  }

  function syncDockBounds() {
    if (!biliDockMounted && !shouldMountMiniDock()) return;
    scheduleDockSync();
  }

  async function refreshMiniDockView() {
    if (state.mode !== 'bilibili') return { ok: false, error: '当前非 B 站模式' };
    await syncFromBilibili({ silent: true });
    if (biliDockMounted && window.myIDE?.study?.biliDockRefresh) {
      const res = await window.myIDE.study.biliDockRefresh().catch(() => null);
      if (res?.ok) {
        setStatus('已刷新 B 站画面');
        return res;
      }
    }
    lastDockRectKey = '';
    await syncDockNow();
    setStatus(biliDockMounted ? '已刷新 B 站画面' : '未检测到 B 站视频画面');
    return { ok: biliDockMounted };
  }

  async function setCenterStageMode(enabled) {
    const next = !!enabled;
    if (next === centerStageMode) return { ok: true, centerStageMode };
    if (next) {
      const hasLocal = state.mode === 'local' && !!state.sourcePath;
      const hasBili = state.mode === 'bilibili' && !!(state.biliUrl || biliConnState === 'linked' || biliConnState === 'paused' || biliConnState === 'no-video');
      if (!hasLocal && !hasBili) {
        setStatus('请先打开本地视频或同步 B 站视频');
        return { ok: false, error: '当前没有可放大的视频' };
      }
      if (popoutMode) {
        await setPopoutMode(false, { reason: 'center', skipDockRestore: true });
      }
      if (state.mode === 'bilibili' && isBrowserMainActive()) {
        if (window.App?.backToEditor) window.App.backToEditor();
      }
      if (state.mode === 'bilibili' && state.biliDock === 'hidden') {
        state.biliDock = 'mini';
        try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
      }
      if (state.mode === 'local' && localCollapsed) {
        localCollapsed = false;
      }
      ensureCenterStageDom();
    wireStudyDirCard();
      if (centerHeightPx > 0) applyCenterHeight(centerHeightPx, { persist: false });
    }

    const wasLocalPlaying = state.mode === 'local' && videoEl && !videoEl.paused && !!state.sourcePath;
    centerStageMode = next;
    if (centerStageEl) centerStageEl.classList.toggle('hidden', !centerStageMode);
    if (centerResizerEl) centerResizerEl.classList.toggle('hidden', !centerStageMode);
    if (typeof document !== 'undefined') document.body.classList.toggle('study-center-open', centerStageMode);

    if (state.mode === 'local' && videoEl) {
      if (centerStageMode && centerSlotEl && videoEl.parentElement !== centerSlotEl) {
        centerSlotEl.appendChild(videoEl);
        videoEl.controls = false;
      } else if (!centerStageMode && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
        videoEl.controls = false;
        videoWrapEl.appendChild(videoEl);
      }
      if (wasLocalPlaying) {
        Promise.resolve(videoEl.play?.()).catch(() => {});
      }
    }

    syncPlayerBarPlacement();
    syncUi();
    if (centerStageMode) flushPendingWhenVisible();
    if (state.mode === 'bilibili') {
      await syncDockNow();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { void syncDockNow(); });
      }
    }
    if (centerStageMode && centerStageEl && typeof centerStageEl.focus === 'function') {
      try { centerStageEl.focus({ preventScroll: true }); } catch {}
    }
    syncBiliPolling({ skipImmediate: true });
    setStatus(centerStageMode ? '已进入中栏分屏播放（Esc 缩回小窗）' : '已缩回左侧小窗');
    notify();
    return { ok: true, centerStageMode };
  }

  function toggleCenterStageMode() {
    return setCenterStageMode(!centerStageMode);
  }

  async function setPopoutMode(enabled, { reason = 'close', skipDockRestore = false } = {}) {
    const next = !!enabled;
    if (next) {
      const hasLocal = state.mode === 'local' && !!state.sourcePath;
      const hasBili = state.mode === 'bilibili' && !!(state.biliUrl || biliConnState === 'linked' || biliConnState === 'paused' || biliConnState === 'no-video');
      if (!hasLocal && !hasBili) {
        setStatus('请先打开本地视频或同步 B 站视频');
        return { ok: false, error: '当前没有可弹出的视频' };
      }
      if (!window.myIDE?.study?.popoutOpen) {
        setStatus('当前环境不支持独立窗口');
        return { ok: false, error: '独立窗口接口不可用' };
      }
      if (state.mode === 'bilibili' && isBrowserMainActive()) {
        if (window.App?.backToEditor) window.App.backToEditor();
      }
      if (state.mode === 'bilibili') {
        biliActivated = true;
      }

      const initialLocalPaused = state.mode === 'local'
        ? (videoEl ? !!videoEl.paused : !!state.paused)
        : !!state.paused;

      if (centerStageMode) {
        centerStageMode = false;
        if (centerStageEl) centerStageEl.classList.add('hidden');
        if (centerResizerEl) centerResizerEl.classList.add('hidden');
        if (typeof document !== 'undefined') document.body.classList.remove('study-center-open');
        if (state.mode === 'local' && videoEl && videoWrapEl && videoEl.parentElement !== videoWrapEl) {
          videoEl.controls = false;
          videoWrapEl.appendChild(videoEl);
        }
        syncPlayerBarPlacement();
      }

      if (state.mode === 'local' && videoEl && !videoEl.paused) {
        try { videoEl.pause(); } catch {}
      }
      if (state.mode === 'local' && localCollapsed) {
        localCollapsed = false;
      }

      const payload = {
        mode: state.mode,
        title: state.title || (state.mode === 'bilibili' ? (biliVideoKey(state.biliUrl) || 'B 站视频') : '本地视频'),
        fileUrl: state.mode === 'local' ? toFileUrl(state.sourcePath) : '',
        sourcePath: state.mode === 'local' ? state.sourcePath : '',
        biliUrl: state.mode === 'bilibili' ? state.biliUrl : '',
        currentTime: state.currentTime || 0,
        duration: state.duration || 0,
        playbackRate: state.speed || 1,
        paused: initialLocalPaused,
        muted: !!state.muted,
        volume: state.volume,
        pinned: !!popoutPinned,
        themeVars: collectThemeVars(),
      };

      const res = await window.myIDE.study.popoutOpen(payload).catch((e) => ({ ok: false, error: e?.message || '打开独立窗口失败' }));
      if (!res?.ok) {
        if (state.mode === 'local' && !initialLocalPaused && videoEl) {
          Promise.resolve(videoEl.play?.()).catch(() => {});
        }
        setStatus(res?.error || '打开独立窗口失败');
        syncUi();
        scheduleDockSync();
        return res || { ok: false, error: '打开独立窗口失败' };
      }

      popoutMode = true;
      popoutOpenMountSeq = ++biliDockMountSeq;
      if (typeof res.pinned === 'boolean') popoutPinned = res.pinned;
      biliDockMounted = false;
      lastDockRectKey = '';
      lastDockTargetKey = '';
      state.paused = initialLocalPaused;
      syncUi();
      syncBiliPolling({ skipImmediate: true });
      setStatus('已在独立置顶窗口播放');
      notify();
      return { ok: true, popoutMode: true, pinned: popoutPinned };
    }

    if (!popoutMode) return { ok: true, popoutMode: false };
    popoutMode = false;
    biliDockMounted = false;
    lastDockRectKey = '';
    lastDockTargetKey = '';
    if (window.myIDE?.study?.popoutClose) {
      await window.myIDE.study.popoutClose({ reason }).catch(() => {});
    }
    if (!skipDockRestore && state.mode === 'bilibili') {
      state.biliDock = 'mini';
      try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
    }
    syncUi();
    if (!skipDockRestore && state.mode === 'bilibili') {
      if (shouldMountMiniDock()) await syncDockNow();
      else await window.myIDE?.study?.biliDockHide?.().catch(() => {});
    }
    syncBiliPolling({ skipImmediate: true });
    if (reason !== 'center') setStatus('已缩回主窗口');
    notify();
    return { ok: true, popoutMode: false };
  }

  function togglePopoutMode() {
    return setPopoutMode(!popoutMode, { reason: 'dock' });
  }

  async function setPopoutPinned(pinned) {
    const next = typeof pinned === 'boolean' ? pinned : !popoutPinned;
    popoutPinned = next;
    try { localStorage.setItem(POPOUT_PIN_LS_KEY, next ? '1' : '0'); } catch {}
    if (popoutMode && window.myIDE?.study?.popoutPin) {
      const res = await window.myIDE.study.popoutPin(next).catch(() => null);
      if (res && typeof res.pinned === 'boolean') popoutPinned = res.pinned;
    }
    syncUi();
    notify();
    return { ok: true, pinned: popoutPinned };
  }

  function handlePopoutState(st = {}) {
    if (!st || typeof st !== 'object') return;
    if (typeof st.pinned === 'boolean') {
      popoutPinned = st.pinned;
      try { localStorage.setItem(POPOUT_PIN_LS_KEY, popoutPinned ? '1' : '0'); } catch {}
      if (st.source === 'pin') {
        syncUi();
        notify();
        return;
      }
    }
    if (!popoutMode || st.source !== 'popout' || state.mode !== 'local') return;
    let changed = false;
    if (Number.isFinite(Number(st.currentTime))) {
      state.currentTime = Math.max(0, Number(st.currentTime));
      changed = true;
    }
    if (Number.isFinite(Number(st.duration)) && Number(st.duration) > 0) {
      state.duration = Number(st.duration);
    }
    if (typeof st.paused === 'boolean') {
      state.paused = st.paused;
      changed = true;
    }
    if (Number.isFinite(Number(st.playbackRate)) && Number(st.playbackRate) > 0) {
      state.speed = Number(st.playbackRate);
    }
    if (typeof st.muted === 'boolean') state.muted = st.muted;
    if (Number.isFinite(Number(st.volume))) {
      state.volume = Math.max(0, Math.min(1, Number(st.volume)));
    }
    if (changed) {
      syncUi();
      notify();
    }
  }

  function handlePopoutClosed(info = {}) {
    const wasPopout = popoutMode;
    popoutMode = false;
    // 若在 popout 关闭事件到达前已由更新的 mountSeq 重新挂载了中栏/小窗，绝不盲目清空 biliDockMounted
    const alreadyRemounted = biliDockMounted && biliDockMountSeq > popoutOpenMountSeq;
    if (!alreadyRemounted) {
      biliDockMounted = false;
      lastDockRectKey = '';
      lastDockTargetKey = '';
    }

    if ((info.mode === 'local' || state.mode === 'local') && state.mode === 'local') {
      if (Number.isFinite(Number(info.currentTime))) state.currentTime = Math.max(0, Number(info.currentTime));
      if (Number.isFinite(Number(info.duration)) && Number(info.duration) > 0) state.duration = Number(info.duration);
      if (Number.isFinite(Number(info.playbackRate)) && Number(info.playbackRate) > 0) state.speed = Number(info.playbackRate);
      if (typeof info.muted === 'boolean') state.muted = info.muted;
      if (Number.isFinite(Number(info.volume))) state.volume = Math.max(0, Math.min(1, Number(info.volume)));
      if (typeof info.paused === 'boolean') state.paused = info.paused;
      if (videoEl && state.sourcePath) {
        try {
          videoEl.playbackRate = state.speed;
          applyAudioToVideo();
          videoEl.currentTime = state.currentTime;
        } catch {}
        if (info.reason !== 'dispose' && info.reason !== 'center' && info.paused === false) {
          Promise.resolve(videoEl.play?.()).catch(() => {});
        }
      }
      saveAudioPrefs();
      syncActiveIntoPlaylist({ touch: false });
      void persistPlaylistCache();
    }

    if (info.reason !== 'center' && info.reason !== 'browser') {
      if (state.mode === 'bilibili') {
        state.biliDock = 'mini';
        try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
      }
      if (info.reason === 'dock' && !visible && window.App?.showTool) {
        window.App.showTool('study');
      }
    }

    syncUi();
    highlightActiveCue({ forceScroll: false });
    if (state.mode === 'bilibili' && info.reason !== 'center' && info.reason !== 'browser') {
      if (shouldMountMiniDock()) void syncDockNow();
      else void window.myIDE?.study?.biliDockHide?.().catch(() => {});
    }
    syncBiliPolling({ skipImmediate: true });
    if (wasPopout && info.reason !== 'center') setStatus('已缩回左侧小窗');
    notify();
  }

  function setLocalCollapsed(collapsed) {
    localCollapsed = !!collapsed;
    if (localCollapsed && centerStageMode) {
      void setCenterStageMode(false);
    }
    syncUi();
    notify();
    return { ok: true, localCollapsed };
  }

  function setBiliDock(mode) {
    const next = mode === 'hidden' ? 'hidden' : 'mini';
    state.biliDock = next;
    try { localStorage.setItem(DOCK_LS_KEY, next); } catch {}
    if (next === 'hidden' && centerStageMode && state.mode === 'bilibili') {
      void setCenterStageMode(false);
    }
    syncUi();
    scheduleDockSync();
    notify();
    return { ok: true, biliDock: state.biliDock };
  }

  function attachDockObservers() {
    if (dockObserversAttached || typeof document === 'undefined') return;
    dockObserversAttached = true;
    if (typeof ResizeObserver === 'function' && biliMiniSlotEl) {
      const ro = new ResizeObserver(() => syncDockBounds());
      ro.observe(biliMiniSlotEl);
      if (centerSlotEl) ro.observe(centerSlotEl);
      if (rootEl) ro.observe(rootEl);
    }
    if (typeof MutationObserver === 'function') {
      const DYNAMIC_OVERLAY_SELECTOR = 'dialog, #study-dir-menu, #space-switcher-menu, #launch-dialog, .img-lightbox, .svg-fullscreen, .md-table-fullscreen, .git-float-menu, .diagram-context-menu, .resize-drag-overlay, .study-center-drag-overlay, .editor-pane-drag-overlay';
      const mo = new MutationObserver((mutations) => {
        const curAppSpace = typeof document !== 'undefined' ? document.body?.dataset?.appSpace : '';
        if (curAppSpace === 'bookshelf' || curAppSpace === 'browser') {
          if (centerStageMode) void setCenterStageMode(false);
          void hideDockNow({ force: true });
          return;
        }
        for (const m of mutations) {
          if (m.type === 'childList') {
            for (const node of m.addedNodes) {
              if (node.nodeType === 1 && node.matches?.(DYNAMIC_OVERLAY_SELECTOR)) {
                mo.observe(node, { attributes: true, attributeFilter: ['class', 'hidden', 'open', 'style'] });
              }
            }
          }
        }
        if ((visible || centerStageMode || biliDockMounted) && state.mode === 'bilibili') scheduleDockSync();
      });
      mo.observe(document.body, { childList: true, attributes: true, attributeFilter: ['class', 'data-workbench-layout', 'data-app-space'] });
      for (const id of ['modal-mask', 'ctx-menu', 'ctx-submenu', 'theme-menu', 'statusbar', 'browser-panel', 'db-panel', 'remote-main', 'clipboard-main', 'launch-main', 'study-dir-menu', 'space-switcher-menu', 'launch-dialog']) {
        const el = document.getElementById(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ['class', 'hidden', 'open', 'style'] });
      }
      const msgOverlayEl = document.getElementById('message-overlay');
      if (msgOverlayEl) {
        mo.observe(msgOverlayEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      }
      const aiPanelEl = document.getElementById('ai-panel');
      if (aiPanelEl) {
        mo.observe(aiPanelEl, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      }
    }
    window.addEventListener('resize', () => {
      if (centerHeightPx > 0 && centerStageMode) applyCenterHeight(centerHeightPx, { persist: false });
      syncDockBounds();
    });
    window.myIDE?.win?.onZoom?.(() => {
      const resync = () => {
        lastDockRectKey = '';
        syncDockBounds();
      };
      setTimeout(resync, 30);
      setTimeout(resync, 180);
    });
  }

  /* ---------- 字幕 / 大纲滚动跟随 ---------- */
  function syncFollowPill() {
    if (!followPillEl) return;
    const show = state.subView === 'cues' && !autoFollow && state.cues.length > 0 && !String(state.filter || '').trim();
    followPillEl.classList.toggle('hidden', !show);
  }

  function pauseAutoFollow() {
    if (!autoFollow) return;
    autoFollow = false;
    syncFollowPill();
  }

  function scrollToActiveCue(activeRow, { smooth = true } = {}) {
    if (!subListEl || !activeRow) return;
    const clientH = subListEl.clientHeight || 0;
    const scrollH = subListEl.scrollHeight || 0;
    if (clientH > 0 && scrollH > clientH) {
      const targetTop = Math.max(
        0,
        Math.min(scrollH - clientH, activeRow.offsetTop - (clientH - activeRow.offsetHeight) / 2)
      );
      if (Math.abs((subListEl.scrollTop || 0) - targetTop) > 4) {
        programmaticScrollUntil = Date.now() + (smooth ? 450 : 80);
        programmaticTargetTop = targetTop;
        programmaticDir = targetTop >= (subListEl.scrollTop || 0) ? 1 : -1;
        if (typeof subListEl.scrollTo === 'function') {
          try {
            subListEl.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' });
            return;
          } catch {}
        }
      }
    }
    try {
      activeRow.scrollIntoView?.({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
    } catch {}
  }

  function resumeAutoFollow() {
    autoFollow = true;
    syncFollowPill();
    highlightActiveCue({ forceScroll: true });
    notify();
  }

  function highlightActiveCue({ forceScroll = false } = {}) {
    if (!subListEl) return;
    if (state.subView === 'videos') {
      syncFollowPill();
      return;
    }
    if (state.subView === 'outline') {
      const activeOutIdx = findActiveOutlineIndex(state.currentTime);
      let activeCard = null;
      subListEl.querySelectorAll('.study-outline-card').forEach((el) => {
        const isAct = Number(el.dataset.idx) === activeOutIdx;
        el.classList.toggle('active', isAct);
        if (isAct) activeCard = el;
      });
      if ((activeOutIdx !== lastActiveOutlineIdx || forceScroll) && activeCard) {
        scrollToActiveCue(activeCard, { smooth: true });
      }
      lastActiveOutlineIdx = activeOutIdx;
      syncFollowPill();
      return;
    }

    if (!state.cues.length) {
      lastActiveCueIdx = -1;
      syncFollowPill();
      return;
    }
    const activeIdx = findActiveCueIndex(state.currentTime);
    let activeRow = null;
    subListEl.querySelectorAll('.study-cue').forEach((el) => {
      const isAct = Number(el.dataset.idx) === activeIdx;
      el.classList.toggle('active', isAct);
      if (isAct) activeRow = el;
    });
    const changed = activeIdx !== lastActiveCueIdx;
    lastActiveCueIdx = activeIdx;
    if ((changed || forceScroll) && autoFollow && activeRow) {
      scrollToActiveCue(activeRow, { smooth: true });
    }
    syncFollowPill();
  }

  function syncBiliPosterEl(posterEl, shouldShow, coverUrl, resumeSec) {
    if (!posterEl) return;
    posterEl.classList.toggle('hidden', !shouldShow);
    if (!shouldShow) return;
    const img = posterEl.querySelector('.study-bili-poster-img');
    if (img) {
      if (coverUrl) {
        if (img.dataset.src !== coverUrl) {
          img.dataset.src = coverUrl;
          img.src = coverUrl;
        }
        img.classList.remove('hidden');
      } else {
        if (img.dataset.src) {
          img.dataset.src = '';
          img.removeAttribute('src');
        }
        img.classList.add('hidden');
      }
    }
    const labelEl = posterEl.querySelector('.study-bili-poster-label');
    if (labelEl) {
      const sec = Math.max(0, Math.floor(Number(resumeSec) || 0));
      labelEl.textContent = sec >= 1 ? `从 ${formatTime(sec)} 继续播放` : '点击播放';
    }
    posterEl.setAttribute('aria-label', secLabelForPoster(resumeSec));
  }

  function secLabelForPoster(resumeSec) {
    const sec = Math.max(0, Math.floor(Number(resumeSec) || 0));
    const title = state.title || 'B 站视频';
    return sec >= 1 ? `从 ${formatTime(sec)} 继续播放 ${title}` : `播放 ${title}`;
  }

  function syncBiliPosters(showBili) {
    const needPoster = !!(showBili && !biliActivated && !popoutMode);
    const activeVid = playlist.videos.find((v) => v.id === playlist.activeId) || null;
    const coverUrl = needPoster ? normalizeCoverUrl(activeVid?.cover || '') : '';
    syncBiliPosterEl(biliMiniPosterEl, needPoster && state.biliDock === 'mini' && !centerStageMode, coverUrl, state.currentTime);
    syncBiliPosterEl(centerPosterEl, needPoster && centerStageMode, coverUrl, state.currentTime);
  }

  /* ---------- UI 同步与三段式渲染 ---------- */
  function syncUi() {
    if (!rootEl || typeof document === 'undefined' || !rootEl.isConnected) return;

    const hasVid = hasCurrentVideo();
    if (emptyVideoEl) emptyVideoEl.classList.toggle('hidden', hasVid);

    const showLocal = hasVid && state.mode === 'local';
    const showBili = hasVid && state.mode === 'bilibili';
    const localCompact = showLocal && (localCollapsed || centerStageMode || popoutMode);

    if (videoWrapEl) {
      videoWrapEl.classList.toggle('hidden', !showLocal);
      videoWrapEl.classList.toggle('is-compact', localCompact);
    }
    if (localStatusEl) {
      localStatusEl.classList.toggle('hidden', !localCompact);
      if (localCompact) {
        const localIsCollapsed = !popoutMode && !centerStageMode && localCollapsed;
        localStatusEl.textContent = localIsCollapsed ? '本地 · 已收起' : '本地';
      }
    }
    if (biliCardEl) biliCardEl.classList.toggle('hidden', !showBili);
    if (videoCornerEl) videoCornerEl.classList.toggle('hidden', !showLocal);
    if (playerBarEl) playerBarEl.classList.toggle('hidden', !hasVid || state.mode === 'bilibili');
    syncPlayerBarPlacement();

    if (biliMiniSlotEl) {
      const showSlot = showBili && state.biliDock === 'mini' && !centerStageMode && !popoutMode;
      biliMiniSlotEl.classList.toggle('hidden', !showSlot);
    }
    syncBiliPosters(showBili);
    if (biliMiniHintEl) {
      biliMiniHintEl.classList.toggle('hidden', !biliActivated || (biliDockMounted && !popoutMode));
    }

    const biliCollapsed = !popoutMode && !centerStageMode && state.biliDock === 'hidden';
    if (biliConnDotEl) {
      const dotState = biliConnState === 'error'
        ? 'error'
        : ((state.biliUrl && biliActivated) ? biliConnState : 'idle');
      biliConnDotEl.dataset.state = dotState;
      biliConnDotEl.title = biliConnState === 'error'
        ? 'B 站播放器连接异常'
        : (!biliActivated && state.biliUrl
          ? '点击封面开始播放'
          : (state.biliUrl ? `进度 ${formatTime(state.currentTime)} / ${formatTime(state.duration)}` : '尚未连接 B 站视频'));
    }
    if (biliSourceTagEl) {
      let tagText = 'B站';
      if (biliConnState === 'error') tagText = 'B站 · 连接异常';
      else if (biliCollapsed) tagText = 'B站 · 已收起';
      else if (!state.biliUrl) tagText = 'B站 · 待连接';
      else if (!biliActivated) tagText = 'B站 · 待播放';
      else if (biliConnState === 'no-video') tagText = 'B站 · 待打开视频页';
      else if (biliConnState === 'paused') tagText = 'B站 · 已暂停';
      biliSourceTagEl.textContent = tagText;
      biliSourceTagEl.title = state.title ? `${state.title}\n${state.biliUrl || ''}` : 'B站播放器状态';
    }

    const biliPlace = biliCollapsed ? '' : (popoutMode ? 'popout' : (centerStageMode ? 'center' : 'mini'));
    for (const [btn, place] of [[biliMiniBtn, 'mini'], [biliCenterBtn, 'center'], [biliPopoutBtn, 'popout']]) {
      if (!btn) continue;
      const active = biliPlace === place;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    }
    if (biliDockToggleBtn) {
      biliDockToggleBtn.classList.remove('active');
      biliDockToggleBtn.innerHTML = biliCollapsed ? SVG.chevronDown : SVG.chevronUp;
      const label = biliCollapsed ? '展开画面' : '收起画面';
      biliDockToggleBtn.title = biliCollapsed ? '展开小窗画面' : '收起画面（仅保留进度与字幕）';
      biliDockToggleBtn.setAttribute('aria-label', label);
      biliDockToggleBtn.setAttribute('aria-expanded', String(!biliCollapsed));
    }

    const localIsCollapsed = !popoutMode && !centerStageMode && localCollapsed;
    const localPlace = localIsCollapsed ? '' : (popoutMode ? 'popout' : (centerStageMode ? 'center' : 'mini'));
    for (const [btn, place] of [[localMiniBtn, 'mini'], [localCenterBtn, 'center'], [localPopoutBtn, 'popout']]) {
      if (!btn) continue;
      const active = localPlace === place;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    }
    if (localDockToggleBtn) {
      localDockToggleBtn.classList.remove('active');
      localDockToggleBtn.innerHTML = localIsCollapsed ? SVG.chevronDown : SVG.chevronUp;
      const label = localIsCollapsed ? '展开画面' : '收起画面';
      localDockToggleBtn.title = label;
      localDockToggleBtn.setAttribute('aria-label', label);
      localDockToggleBtn.setAttribute('aria-expanded', String(!localIsCollapsed));
    }

    const dur = Math.max(1, Math.round(state.duration || (state.cues.at(-1)?.to || 0) || 1));
    const curVal = Math.min(dur, Math.round(state.currentTime || 0));
    if (timelineEl) {
      timelineEl.max = String(dur);
      timelineEl.value = String(curVal);
    }
    if (timeEl) timeEl.textContent = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
    if (playBtn) {
      playBtn.innerHTML = state.paused ? SVG.play : SVG.pause;
      playBtn.setAttribute('aria-label', state.paused ? '播放' : '暂停');
      playBtn.title = state.paused ? '播放 (Space)' : '暂停 (Space)';
    }
    if (speedBtn) speedBtn.textContent = formatSpeed(state.speed);
    const isMuted = state.muted || state.volume <= 0;
    const pct = isMuted ? 0 : Math.round(Math.max(0, Math.min(1, state.volume)) * 100);
    if (muteBtn) {
      muteBtn.innerHTML = isMuted ? SVG.volOff : SVG.volOn;
      muteBtn.classList.toggle('active', isMuted);
      muteBtn.title = isMuted ? '取消静音 (M)' : `静音 (M) · 当前 ${pct}%`;
      muteBtn.setAttribute('aria-label', isMuted ? '取消静音' : '静音');
      muteBtn.setAttribute('aria-pressed', String(isMuted));
    }
    if (volWrapEl) {
      volWrapEl.classList.toggle('is-muted', isMuted);
    }
    if (volumeEl) {
      if (Number(volumeEl.value) !== pct) volumeEl.value = String(pct);
      volumeEl.style.setProperty('--vol-pct', `${pct}%`);
      volumeEl.title = isMuted ? '已静音 (0%)' : `音量 ${pct}%`;
      volumeEl.setAttribute('aria-valuetext', isMuted ? '已静音' : `${pct}%`);
    }

    if (quickNoteTsEl) quickNoteTsEl.textContent = formatTime(state.currentTime);
    if (withFrameBtn) {
      const on = !!state.withFrame;
      withFrameBtn.classList.toggle('active', on);
      withFrameBtn.setAttribute('aria-pressed', String(on));
      withFrameBtn.title = on
        ? '提问附带当前画面（已开启，点击关闭）'
        : '提问附带当前画面（已关闭，点击开启）';
    }

    // 第 3 段 Tab 计数与状态
    rootEl.querySelectorAll('.study-sub-tab').forEach((b) => {
      const act = b.dataset.subView === state.subView;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', String(act));
    });
    const curStudyRoot = getStudyRoot();
    const rootItemsCount = curStudyRoot ? (fileTreeCache.get(normPath(curStudyRoot))?.length || 0) : 0;
    const setTabCount = (el, n) => {
      if (!el) return;
      const num = Math.max(0, Number(n) || 0);
      el.textContent = String(num);
      el.dataset.zero = num > 0 ? '0' : '1';
    };
    setTabCount(subVideosCountEl, playlist.videos.length);
    setTabCount(subCuesCountEl, state.cues.length || 0);
    setTabCount(subOutlineCountEl, state.outline.length || 0);
    setTabCount(subFilesCountEl, rootItemsCount);

    if (playlistAddBtn) {
      playlistAddBtn.classList.toggle('hidden', state.subView !== 'videos');
      playlistAddBtn.classList.toggle('active', addBarOpen && state.subView === 'videos');
      playlistAddBtn.setAttribute('aria-expanded', String(addBarOpen && state.subView === 'videos'));
    }
    if (playlistNewFolderBtn) {
      playlistNewFolderBtn.classList.toggle('hidden', state.subView !== 'videos');
    }
    if (outlineRefreshBtn) outlineRefreshBtn.classList.toggle('hidden', state.subView !== 'outline');
    if (fileBarEl) {
      fileBarEl.classList.toggle('hidden', state.subView !== 'files' || !curStudyRoot);
    }
    syncDocOutlineChrome();
    if (fileRootPathEl) {
      fileRootPathEl.textContent = curStudyRoot ? abbreviateStudyPath(curStudyRoot) : '';
      fileRootPathEl.title = curStudyRoot || '';
    }
    if (subSearchRowEl) subSearchRowEl.classList.toggle('hidden', state.subView === 'videos' || state.subView === 'files');
    if (subClearEl) subClearEl.classList.toggle('hidden', !String(state.filter || '').length);
    if (subSearchEl && document.activeElement !== subSearchEl) {
      subSearchEl.value = state.filter || '';
      subSearchEl.placeholder = state.subView === 'outline' ? '搜索大纲…' : '搜索字幕…';
    }

    if (langBarEl && biliLangSelectEl) {
      const hasLangs = state.subView === 'cues' && state.mode === 'bilibili' && state.biliLanguages.length > 0;
      langBarEl.classList.toggle('hidden', !hasLangs);
      if (hasLangs) {
        const curSig = state.biliLanguages.map((l) => `${l.id}:${l.name}`).join('|');
        if (biliLangSelectEl.dataset.sig !== curSig) {
          biliLangSelectEl.dataset.sig = curSig;
          biliLangSelectEl.replaceChildren();
          for (const lang of state.biliLanguages) {
            const opt = document.createElement('option');
            opt.value = lang.id;
            opt.textContent = lang.name || lang.id;
            biliLangSelectEl.appendChild(opt);
          }
        }
        if (state.biliLanguage) biliLangSelectEl.value = state.biliLanguage;
      }
    }

    if (centerTitleEl) {
      centerTitleEl.textContent = state.title || (state.mode === 'bilibili' ? (state.biliUrl || 'B 站视频') : '本地视频');
    }
    if (centerPopoutBtn) {
      centerPopoutBtn.classList.toggle('active', popoutMode);
    }

    syncFileTreeActiveHighlight();
    highlightActiveCue();
  }

  function abbreviateStudyPath(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    if (!clean) return '';
    const parts = clean.split(/[\\/]/).filter(Boolean);
    if (parts.length <= 2) return clean;
    return '…/' + parts.slice(-2).join('/');
  }

  const STUDY_FILE_TREE_IGNORE = new Set(['.myide', '.git', 'node_modules', '__pycache__', '.obsidian', '.cache', '.turbo']);

  function sortFileTreeItems(items) {
    return (Array.isArray(items) ? items : [])
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const name = String(item.name || baseName(item.path || '')).trim();
        const itemPath = String(item.path || '').trim();
        if (!name || !itemPath || name === '.' || name === '..') return null;
        if (STUDY_FILE_TREE_IGNORE.has(name.toLowerCase())) return null;
        const type = item.type === 'dir' || item.isDir ? 'dir' : 'file';
        return { name, path: itemPath, type, mtimeMs: Number(item.mtimeMs || item.mtime || 0) };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        if (fileTreeSortBy === 'mtime' && a.mtimeMs !== b.mtimeMs) {
          return b.mtimeMs - a.mtimeMs;
        }
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
      });
  }

  async function ensureFileDirLoaded(dirPath, { force = false } = {}) {
    const target = normalizeRootDir(dirPath);
    if (!target || !window.myIDE?.fs?.readDir) return [];
    const key = normPath(target);
    if (!force && fileTreeCache.has(key)) return fileTreeCache.get(key) || [];
    if (fileTreeLoading.has(key)) return fileTreeCache.get(key) || [];
    const seq = ++fileTreeLoadSeq;
    const scopeAtStart = getStudyRoot();
    fileTreeLoading.add(key);
    fileTreeErrors.delete(key);
    try {
      const raw = await window.myIDE.fs.readDir(target, false);
      const sorted = sortFileTreeItems(raw);
      if (normPath(getStudyRoot()) !== normPath(scopeAtStart)) return [];
      fileTreeCache.set(key, sorted);
      return sorted;
    } catch (e) {
      if (normPath(getStudyRoot()) === normPath(scopeAtStart)) {
        fileTreeErrors.set(key, e?.message || '读取目录失败');
      }
      return [];
    } finally {
      fileTreeLoading.delete(key);
      if (normPath(getStudyRoot()) === normPath(scopeAtStart) && (seq <= fileTreeLoadSeq)) {
        const curStudyRoot = getStudyRoot();
        const cnt = curStudyRoot ? (fileTreeCache.get(normPath(curStudyRoot))?.length || 0) : 0;
        if (subFilesCountEl) { subFilesCountEl.textContent = String(cnt); subFilesCountEl.dataset.zero = cnt > 0 ? '0' : '1'; }
        if (state.subView === 'files') renderFileTree();
      }
    }
  }

  async function refreshStudyFileTree({ silent = false, invalidateAll = true } = {}) {
    const studyRoot = getStudyRoot();
    if (!studyRoot) {
      fileTreeCache.clear();
      fileTreeErrors.clear();
      if (subFilesCountEl) { subFilesCountEl.textContent = '0'; subFilesCountEl.dataset.zero = '1'; }
      if (state.subView === 'files') renderFileTree();
      return { ok: true, count: 0 };
    }
    if (invalidateAll) {
      fileTreeCache.clear();
      fileTreeErrors.clear();
    }
    await ensureFileDirLoaded(studyRoot, { force: true });
    const visited = new Set([normPath(studyRoot)]);
    const validExpanded = new Set();
    const loadExpandedChildren = async (parentPath) => {
      const items = fileTreeCache.get(normPath(parentPath)) || [];
      for (const item of items) {
        if (item.type !== 'dir') continue;
        const dKey = normPath(item.path);
        if (!fileTreeExpanded.has(dKey) || visited.has(dKey)) continue;
        visited.add(dKey);
        validExpanded.add(dKey);
        await ensureFileDirLoaded(item.path, { force: true });
        await loadExpandedChildren(item.path);
      }
    };
    await loadExpandedChildren(studyRoot);
    for (const dirKey of [...fileTreeExpanded]) {
      if (!validExpanded.has(dirKey)) fileTreeExpanded.delete(dirKey);
    }
    syncUi();
    if (state.subView === 'files') renderFileTree();
    if (!silent) setStatus('已刷新学习目录');
    return { ok: true, count: fileTreeCache.get(normPath(studyRoot))?.length || 0 };
  }

  function resolveStudyTargetDir(explicitDir = '') {
    const studyRoot = getStudyRoot();
    if (!studyRoot) return '';
    const cleanExplicit = String(explicitDir || '').trim();
    if (cleanExplicit) return cleanExplicit;
    // 顶栏新建按钮始终创建在学习项目根目录，避免选中前一次新建的目录而套娃
    return studyRoot;
  }

  function formatCreateLocationLabel(targetDir, studyRoot) {
    const rel = normPath(targetDir) === normPath(studyRoot) ? '' : toRelPath(targetDir);
    return rel ? `位置：${rel}/` : '位置：根目录';
  }

  function studyFileIcon(item, expanded = false) {
    if (item.type === 'dir') return expanded ? SVG.folderOpen : SVG.folder;
    if (typeof window.App?.ftIcon === 'function') return window.App.ftIcon(item.name || '');
    const lower = String(item.name || '').toLowerCase();
    if (/\.(md|markdown|txt)$/i.test(lower)) return SVG.note;
    if (/\.drawio$/i.test(lower)) return SVG.diagram;
    return SVG.file;
  }

  function findStudyTreeItem(targetPath) {
    const key = normPath(targetPath);
    if (!key) return null;
    for (const list of fileTreeCache.values()) {
      for (const item of list || []) {
        if (normPath(item.path) === key) return item;
      }
    }
    return null;
  }

  async function createStudyDrawio(targetDirOverride = '') {
    const studyRoot = getStudyRoot();
    if (!studyRoot) {
      setStatus('请先绑定学习目录');
      return { ok: false, error: '请先绑定学习目录' };
    }
    const targetDir = resolveStudyTargetDir(targetDirOverride);
    const locLabel = formatCreateLocationLabel(targetDir, studyRoot);
    const rawName = (await window.Modal?.prompt?.(
      '新建 draw.io 图表',
      locLabel,
      '',
      { placeholder: '输入图表名称（自动补全 .drawio）' }
    ))?.trim();
    if (!rawName) return { ok: false, cancelled: true };
    const cleanInput = rawName.replace(/[\\/]+$/, '').trim();
    if (!cleanInput || cleanInput === '.' || cleanInput === '..') return { ok: false, cancelled: true };
    const finalName = /\.drawio$/i.test(cleanInput) ? cleanInput : `${cleanInput}.drawio`;
    let createdPath = '';
    if (window.myIDE?.fs?.createItem) {
      const res = await window.myIDE.fs.createItem(studyRoot, targetDir, finalName, 'drawio');
      if (!res?.ok) {
        const msg = res?.error || '创建图表失败';
        MI.toast(msg, 'err');
        return { ok: false, error: msg };
      }
      createdPath = res.path || joinPath(targetDir, finalName);
      if (window.myIDE?.fs?.writeFile) {
        const existing = await window.myIDE.fs.readFile?.(createdPath).catch(() => null);
        if (!existing?.content) await window.myIDE.fs.writeFile(createdPath, STARTER_DRAWIO);
      }
    } else if (window.myIDE?.fs?.writeFile) {
      createdPath = joinPath(targetDir, finalName);
      await window.myIDE.fs.writeFile(createdPath, STARTER_DRAWIO);
    }
    if (!createdPath) return { ok: false };
    fileTreeExpanded.add(normPath(targetDir));
    fileTreeSelectedPath = createdPath;
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    await window.Viewer?.openFile?.(createdPath);
    syncFileTreeActiveHighlight();
    return { ok: true, path: createdPath };
  }

  function copyStudyItem(item, mode = 'copy') {
    if (!item?.path) return false;
    fileTreeClipboard = { mode, path: item.path, name: item.name, type: item.type };
    window.MI?.toast?.(`已${mode === 'cut' ? '剪切' : '复制'}「${item.name}」`, 'ok');
    return true;
  }

  async function moveStudyItem(srcPath, destDir) {
    const studyRoot = getStudyRoot();
    if (!studyRoot || !srcPath || !destDir || !window.myIDE?.fs?.move) return false;
    const srcNorm = normPath(srcPath);
    const destNorm = normPath(destDir);
    const srcParentNorm = normPath(dirOfPath(srcPath));
    if (srcParentNorm === destNorm || srcNorm === destNorm || destNorm.startsWith(srcNorm + '/')) return false;
    const res = await window.myIDE.fs.move(srcPath, destDir);
    if (!res?.ok) {
      window.MI?.toast?.(res?.error || '移动失败', 'err');
      return false;
    }
    const nextPath = res.path || joinPath(destDir, baseName(srcPath));
    window.Viewer?.renamed?.(srcPath, nextPath);
    if (normPath(fileTreeSelectedPath) === srcNorm) fileTreeSelectedPath = nextPath;
    fileTreeExpanded.add(destNorm);
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    return true;
  }

  async function copyExternalIntoStudy(sources, destDir) {
    const studyRoot = getStudyRoot();
    const list = (sources || []).filter(Boolean);
    if (!studyRoot || !destDir || !list.length || !window.myIDE?.fs?.copyPrepare || !window.myIDE?.fs?.copyCommit) return false;
    const prepared = await window.myIDE.fs.copyPrepare(studyRoot, list, destDir);
    if (!prepared?.ok) {
      window.MI?.toast?.(prepared?.error || '复制准备失败', 'err');
      return false;
    }
    let overwrite = false;
    if (prepared.conflicts?.length) {
      overwrite = !!(await window.Modal?.confirm?.(
        '覆盖同名文件？',
        `目标目录已存在 ${prepared.conflicts.length} 个同名项，是否覆盖？`,
        { okText: '确定覆盖', cancelText: '取消' }
      ));
      if (!overwrite) {
        if (prepared.operationId) await window.myIDE.fs.copyClear?.(studyRoot, prepared.operationId).catch(() => {});
        return false;
      }
    }
    const result = await window.myIDE.fs.copyCommit(studyRoot, prepared.operationId, overwrite);
    if (!result?.ok) {
      window.MI?.toast?.(result?.error || '复制失败', 'err');
      return false;
    }
    fileTreeExpanded.add(normPath(destDir));
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    return true;
  }

  async function pasteStudyInto(destDirOverride = '') {
    const studyRoot = getStudyRoot();
    const destDir = destDirOverride || studyRoot;
    const clip = fileTreeClipboard;
    if (!clip || !studyRoot || !destDir) {
      window.MI?.toast?.('剪贴板为空', 'err');
      return false;
    }
    if (clip.mode === 'cut') {
      const ok = await moveStudyItem(clip.path, destDir);
      if (ok) fileTreeClipboard = null;
      return ok;
    }
    const srcParent = normPath(dirOfPath(clip.path));
    if (srcParent === normPath(destDir) && clip.type === 'file' && window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      const read = await window.myIDE.fs.readFile(clip.path);
      if (read?.error) {
        window.MI?.toast?.(read.error, 'err');
        return false;
      }
      const dot = clip.name.lastIndexOf('.');
      const stem = dot > 0 ? clip.name.slice(0, dot) : clip.name;
      const ext = dot > 0 ? clip.name.slice(dot) : '';
      const existingList = fileTreeCache.get(normPath(destDir)) || [];
      let copyName = `${stem} 副本${ext}`;
      let idx = 2;
      while (existingList.some((x) => x.name.toLowerCase() === copyName.toLowerCase())) {
        copyName = `${stem} 副本 ${idx++}${ext}`;
      }
      const copyPath = joinPath(destDir, copyName);
      if (window.myIDE.fs.createItem) {
        await window.myIDE.fs.createItem(studyRoot, destDir, copyName, 'file');
      }
      await window.myIDE.fs.writeFile(copyPath, read?.content ?? '');
      fileTreeSelectedPath = copyPath;
      await refreshStudyFileTree({ silent: true, invalidateAll: true });
      return true;
    }
    return copyExternalIntoStudy([clip.path], destDir);
  }

  async function createStudyFile(targetDirOverride = '') {
    const studyRoot = getStudyRoot();
    if (!studyRoot) {
      setStatus('请先绑定学习目录');
      return { ok: false, error: '请先绑定学习目录' };
    }
    const targetDir = resolveStudyTargetDir(targetDirOverride);
    const locLabel = formatCreateLocationLabel(targetDir, studyRoot);
    const rawName = (await window.Modal?.prompt?.(
      '新建文件',
      locLabel,
      '',
      { placeholder: '输入文件名（如 notes.md、arch.drawio、demo.html、script.py；无后缀默认 .md）' }
    ))?.trim();
    if (!rawName) return { ok: false, cancelled: true };
    const cleanInput = rawName.replace(/[\\/]+$/, '').trim();
    if (!cleanInput || cleanInput === '.' || cleanInput === '..') {
      return { ok: false, cancelled: true };
    }
    // 仅当文件名不含 '.' 时默认补 '.md'，其余完整保留用户指定的任意扩展名
    const finalName = cleanInput.includes('.') ? cleanInput : `${cleanInput}.md`;
    const extMatch = /\.([^.]+)$/.exec(finalName);
    const ext = extMatch ? extMatch[1].toLowerCase() : '';
    const stem = finalName.replace(/\.[^.]+$/, '') || '未命名';
    let initialContent = '';
    if (ext === 'md' || ext === 'markdown') {
      initialContent = `# ${stem}\n\n`;
    } else if (ext === 'drawio') {
      initialContent = STARTER_DRAWIO;
    } else if (ext === 'html' || ext === 'htm') {
      initialContent = STARTER_DEMO_HTML;
    }

    let createdPath = '';
    if (window.myIDE?.fs?.createItem) {
      const res = await window.myIDE.fs.createItem(studyRoot, targetDir, finalName, 'file');
      if (!res?.ok) {
        const msg = res?.error || '创建文件失败';
        MI.toast(msg, 'err');
        return { ok: false, error: msg };
      }
      createdPath = res.path;
    } else if (window.myIDE?.fs?.writeFile) {
      createdPath = joinPath(targetDir, finalName);
    }
    if (createdPath && window.myIDE?.fs?.writeFile && (initialContent !== '' || !window.myIDE?.fs?.createItem)) {
      try { await writeTextFileWithVersion(createdPath, initialContent); } catch {}
    }
    if (normPath(targetDir) !== normPath(studyRoot)) {
      fileTreeExpanded.add(normPath(targetDir));
    }
    if (createdPath) fileTreeSelectedPath = createdPath;
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    if (createdPath && window.Viewer?.openFile) {
      await window.Viewer.openFile(createdPath);
      syncUi();
      scheduleDockSync();
    }
    setStatus(`已创建文件：${finalName}`);
    return { ok: true, path: createdPath, name: finalName };
  }
  const createStudyNote = createStudyFile;

  async function createStudyDir(targetDirOverride = '') {
    const studyRoot = getStudyRoot();
    if (!studyRoot) {
      setStatus('请先绑定学习目录');
      return { ok: false, error: '请先绑定学习目录' };
    }
    const targetDir = resolveStudyTargetDir(targetDirOverride);
    const locLabel = formatCreateLocationLabel(targetDir, studyRoot);
    const name = (await window.Modal?.prompt?.('新建目录', locLabel, '', { placeholder: '输入文件夹名称' }))?.trim();
    if (!name) return { ok: false, cancelled: true };
    if (!window.myIDE?.fs?.createItem) return { ok: false, error: '目录创建接口不可用' };
    const res = await window.myIDE.fs.createItem(studyRoot, targetDir, name, 'dir');
    if (!res?.ok) {
      const msg = res?.error || '创建目录失败';
      MI.toast(msg, 'err');
      return { ok: false, error: msg };
    }
    if (normPath(targetDir) !== normPath(studyRoot)) {
      fileTreeExpanded.add(normPath(targetDir));
    }
    if (res.path) {
      // 不将刚建好的空目录强制展开，并立即预设空缓存避免刷新时卡在「加载中...」
      fileTreeCache.set(normPath(res.path), []);
    }
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    setStatus(`已创建目录：${name}`);
    return { ok: true, path: res.path };
  }

  async function renameStudyItem(item) {
    if (!item?.path || !window.myIDE?.fs?.rename) return { ok: false };
    const nextName = (await window.Modal?.prompt?.('重命名', '新名称', item.name, { splitExtension: item.type !== 'dir' }))?.trim();
    if (!nextName || nextName === item.name) return { ok: false, cancelled: true };
    if (window.Viewer?.releaseMediaHandles) await window.Viewer.releaseMediaHandles([item.path]); else releaseLocalMediaForPaths([item.path]);
    const res = await window.myIDE.fs.rename(item.path, nextName);
    if (res?.ok === false) {
      const msg = res?.error || '重命名失败';
      MI.toast(msg, 'err');
      return { ok: false, error: msg };
    }
    const newPath = res?.path || joinPath(dirOfPath(item.path), nextName);
    if (normPath(fileTreeSelectedPath) === normPath(item.path)) fileTreeSelectedPath = newPath;
    if (item.type === 'dir' && fileTreeExpanded.delete(normPath(item.path))) {
      fileTreeExpanded.add(normPath(newPath));
    }
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    setStatus(`已重命名为：${nextName}`);
    return { ok: true, path: newPath };
  }

  async function deleteStudyItem(item) {
    const studyRoot = getStudyRoot();
    if (!item?.path || !studyRoot) return { ok: false };
    const kindLabel = item.type === 'dir' ? '目录' : '文件';
    const confirmed = await window.Modal?.confirm?.(
      `删除${kindLabel}「${item.name}」`,
      item.type === 'dir'
        ? `确定要删除目录「${item.name}」及其中的全部内容吗？将优先移入系统回收站（若不可用则直接删除）。`
        : `确定要删除文件「${item.name}」吗？将优先移入系统回收站（若不可用则直接删除）。`,
      { okText: '删除', cancelText: '取消', tone: 'danger', danger: true }
    );
    if (!confirmed) return { ok: false, cancelled: true };
    if (window.Viewer?.releaseMediaHandles) await window.Viewer.releaseMediaHandles([item.path]); else releaseLocalMediaForPaths([item.path]);

    let res = null;
    if (window.myIDE?.fs?.trashPlan && window.myIDE?.fs?.trashCommit) {
      const plan = await window.myIDE.fs.trashPlan(studyRoot, [item.path]);
      if (plan?.ok === false) {
        const msg = plan?.error || '删除准备失败';
        MI.toast(msg, 'err');
        return { ok: false, error: msg };
      }
      res = await window.myIDE.fs.trashCommit(studyRoot, plan);
    } else if (window.myIDE?.fs?.remove) {
      res = await window.myIDE.fs.remove(item.path);
    }
    if (res?.ok === false) {
      const msg = res?.error || '删除失败';
      MI.toast(msg, 'err');
      return { ok: false, error: msg };
    }
    if (normPath(fileTreeSelectedPath) === normPath(item.path)) fileTreeSelectedPath = '';
    fileTreeExpanded.delete(normPath(item.path));
    await refreshStudyFileTree({ silent: true, invalidateAll: true });
    setStatus(`已删除${kindLabel}：${item.name}`);
    return { ok: true };
  }

  function openStudyItemMenu(item, anchorOrPos) {
    const studyRoot = getStudyRoot();
    const targetDir = item ? (item.type === 'dir' ? item.path : dirOfPath(item.path)) : studyRoot;
    const items = [];
    let hasSection = false;
    const add = (entry) => { items.push(entry); hasSection = true; };
    const sep = () => { if (hasSection) { items.push({ sep: true }); hasSection = false; } };

    if (item?.type === 'dir' && window.Viewer?.openDir) {
      add({ icon: 'grid', label: '以网格视图打开', act: () => { void window.Viewer.openDir(item.path); } });
    } else if (!item && studyRoot && window.Viewer?.openDir) {
      add({ icon: 'grid', label: '以网格视图打开', act: () => { void window.Viewer.openDir(studyRoot); } });
    }

    sep();
    add({ icon: 'file', label: '新建文件', act: () => { void createStudyFile(targetDir); } });
    add({ icon: 'diagram', label: '新建 draw.io 图表', act: () => { void createStudyDrawio(targetDir); } });
    add({ icon: 'folder', label: '新建文件夹', act: () => { void createStudyDir(targetDir); } });

    sep();
    if (item) {
      add({ icon: 'copy', label: '复制', act: () => { copyStudyItem(item, 'copy'); } });
      add({ icon: 'cut', label: '剪切', act: () => { copyStudyItem(item, 'cut'); } });
    }
    add({ icon: 'paste', label: '粘贴到此处', act: () => { void pasteStudyInto(targetDir); } });
    if (item) {
      add({ icon: 'rename', label: '重命名', act: () => { void renameStudyItem(item); } });
    }

    sep();
    const fullTargetPath = item?.path || studyRoot;
    if (fullTargetPath) {
      add({
        icon: 'path',
        label: '复制完整路径',
        act: () => {
          void window.MI?.copyText?.(fullTargetPath);
          window.MI?.toast?.('已复制完整路径', 'ok');
        },
      });
      add({ icon: 'reveal', label: '在资源管理器中显示', act: () => { window.myIDE?.shell?.showInFolder?.(fullTargetPath); } });
    } else {
      add({ icon: 'refresh', label: '刷新目录', act: () => { void refreshStudyFileTree({ silent: false, invalidateAll: true }); } });
    }
    if (item?.type === 'file' && /\.(md|markdown)$/i.test(item.name || '') && window.MdExport && window.myIDE?.fs?.readFile) {
      add({
        icon: 'export',
        label: '导出为 HTML',
        act: async () => {
          try {
            const read = await window.myIDE.fs.readFile(item.path);
            if (read?.error) throw Error(read.error);
            await window.MdExport.exportTab({ path: item.path, name: item.name, content: read?.content ?? '' }, { nextToSource: true });
          } catch (err) {
            window.MI?.toast?.('导出失败：' + (err?.message || err), 'err');
          }
        },
      });
    }

    if (item) {
      sep();
      add({ icon: 'trash', label: '移到系统回收站', danger: true, act: () => { void deleteStudyItem(item); } });
    }

    while (items.length && items[items.length - 1].sep) items.pop();

    if (anchorOrPos && typeof anchorOrPos.getBoundingClientRect === 'function') {
      showCtxMenuAt(anchorOrPos, items);
      return;
    }
    const menu = window.App?.resetCtxMenu?.('') || document.getElementById('ctx-menu');
    if (!menu) return;
    menu.innerHTML = '';
    for (const it of items) {
      if (it.sep) {
        const sepEl = document.createElement('div');
        sepEl.className = 'ctx-sep';
        menu.appendChild(sepEl);
        continue;
      }
      const btn = document.createElement('div');
      btn.className = 'ctx-item with-icon' + (it.danger ? ' danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = studyCtxIcon(it.icon) + '<span class="ctx-label"></span>';
      btn.querySelector('.ctx-label').textContent = it.label;
      btn.onclick = (e) => {
        e.stopPropagation();
        menu.classList.add('hidden');
        void it.act?.();
      };
      menu.appendChild(btn);
    }
    menu.classList.remove('hidden');
    const x = Number(anchorOrPos?.clientX) || 20;
    const y = Number(anchorOrPos?.clientY) || 20;
    const w = menu.offsetWidth || 184;
    const h = menu.offsetHeight || 160;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + 'px';
  }

  function syncFileTreeActiveHighlight() {
    if (!subListEl || state.subView !== 'files') return;
    const activeTabKey = normPath(window.Viewer?.activeTab?.path || '');
    const selectedKey = normPath(fileTreeSelectedPath);
    subListEl.querySelectorAll('.study-file-row').forEach((row) => {
      const k = normPath(row.dataset.path || '');
      const isFile = row.dataset.type !== 'dir';
      row.classList.toggle('active', isFile && !!activeTabKey && k === activeTabKey);
      row.classList.toggle('selected', !!selectedKey && k === selectedKey);
    });
  }

  function renderFileTree() {
    if (!subListEl || typeof document === 'undefined' || !subListEl.isConnected) return;
    subListEl.replaceChildren();
    const studyRoot = getStudyRoot();
    if (!studyRoot) {
      const empty = document.createElement('div');
      empty.className = 'study-sub-empty';
      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = SVG.folder;
      if (iconWrap.firstChild) empty.appendChild(iconWrap.firstChild);

      const title = document.createElement('div');
      title.className = 'study-sub-empty-title';
      title.textContent = '尚未绑定学习目录';

      const desc = document.createElement('div');
      desc.className = 'study-sub-empty-desc';
      desc.textContent = '视频与字幕可继续观看，绑定目录后可在此管理笔记与 AI 产物';

      const acts = document.createElement('div');
      acts.className = 'study-sub-empty-acts';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.id = 'study-files-open-dir';
      openBtn.className = 'study-mini-btn';
      openBtn.textContent = '打开已有目录';
      openBtn.onclick = () => { void window.App?.openStudyFolder?.(); };

      const createBtn = document.createElement('button');
      createBtn.type = 'button';
      createBtn.id = 'study-files-create-dir';
      createBtn.className = 'study-mini-btn';
      createBtn.textContent = '新建学习目录';
      createBtn.onclick = () => { void window.App?.createStudyProject?.(); };

      acts.append(openBtn, createBtn);
      empty.append(title, desc, acts);
      subListEl.appendChild(empty);
      return;
    }

    const rootKey = normPath(studyRoot);
    if (!fileTreeCache.has(rootKey)) {
      const loading = document.createElement('div');
      loading.className = 'study-file-empty-hint';
      loading.textContent = fileTreeErrors.get(rootKey) || (fileTreeLoading.has(rootKey) ? '正在读取学习目录…' : '正在读取学习目录…');
      subListEl.appendChild(loading);
      if (!fileTreeLoading.has(rootKey) && !fileTreeErrors.has(rootKey)) {
        void ensureFileDirLoaded(studyRoot);
      }
      return;
    }

    const rootItems = fileTreeCache.get(rootKey) || [];
    if (!rootItems.length) {
      const empty = document.createElement('div');
      empty.className = 'study-sub-empty';
      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = SVG.folder;
      if (iconWrap.firstChild) empty.appendChild(iconWrap.firstChild);

      const title = document.createElement('div');
      title.className = 'study-sub-empty-title';
      title.textContent = '学习目录暂无文件';

      const desc = document.createElement('div');
      desc.className = 'study-sub-empty-desc';
      desc.textContent = '可先新建学习笔记，或通过快捷笔记/截帧/AI 产出自动写入此目录';

      const acts = document.createElement('div');
      acts.className = 'study-sub-empty-acts';
      const newNoteBtn = document.createElement('button');
      newNoteBtn.type = 'button';
      newNoteBtn.className = 'study-mini-btn';
      newNoteBtn.textContent = '+ 新建文件';
      newNoteBtn.onclick = () => { void createStudyFile(); };
      acts.appendChild(newNoteBtn);
      empty.append(title, desc, acts);
      subListEl.appendChild(empty);
      return;
    }

    const treeWrap = document.createElement('div');
    treeWrap.className = 'study-file-tree';
    treeWrap.setAttribute('role', 'tree');
    treeWrap.setAttribute('aria-label', '学习目录文件');
    treeWrap.tabIndex = 0;

    const filterNeedle = String(fileTreeFilterQuery || '').trim().toLowerCase();
    const hasLoadedMatch = (dirPath) => {
      if (!filterNeedle) return true;
      const list = fileTreeCache.get(normPath(dirPath)) || [];
      return list.some((it) => {
        if (String(it.name || '').toLowerCase().includes(filterNeedle)) return true;
        if (it.type === 'dir') return hasLoadedMatch(it.path);
        return false;
      });
    };
    const itemMatchesFilter = (item) => {
      if (!filterNeedle) return true;
      if (String(item.name || '').toLowerCase().includes(filterNeedle)) return true;
      if (item.type === 'dir') return hasLoadedMatch(item.path);
      return false;
    };

    const activeTabKey = normPath(window.Viewer?.activeTab?.path || '');
    const selectedKey = normPath(fileTreeSelectedPath);

    const renderDirNodes = (dirPath, depth) => {
      const dKey = normPath(dirPath);
      const rawItems = fileTreeCache.get(dKey);
      if (!rawItems) {
        const loadingRow = document.createElement('div');
        loadingRow.className = 'study-file-loading';
        loadingRow.style.paddingLeft = `${10 + depth * 14}px`;
        loadingRow.textContent = fileTreeErrors.get(dKey) || '加载中…';
        treeWrap.appendChild(loadingRow);
        if (!fileTreeLoading.has(dKey) && !fileTreeErrors.has(dKey)) {
          void ensureFileDirLoaded(dirPath).then(() => {
            if (state.subView === 'files') renderSubList();
          });
        }
        return;
      }
      const items = sortFileTreeItems(rawItems).filter(itemMatchesFilter);
      if (!items.length && depth > 0 && !filterNeedle) {
        const emptyRow = document.createElement('div');
        emptyRow.className = 'study-file-empty-hint';
        emptyRow.style.paddingLeft = `${10 + depth * 14}px`;
        emptyRow.textContent = '空目录';
        treeWrap.appendChild(emptyRow);
        return;
      }
      for (const item of items) {
        const itemKey = normPath(item.path);
        const isDir = item.type === 'dir';
        const isExpanded = isDir && (fileTreeExpanded.has(itemKey) || (!!filterNeedle && hasLoadedMatch(item.path)));
        const row = document.createElement('div');
        row.className = 'study-file-row'
          + (isDir ? ' is-dir' : '')
          + (isExpanded ? ' expanded' : '')
          + (!isDir && activeTabKey && itemKey === activeTabKey ? ' active' : '')
          + (selectedKey && itemKey === selectedKey ? ' selected' : '');
        row.dataset.path = item.path;
        row.dataset.type = item.type;
        row.setAttribute('role', 'treeitem');
        if (isDir) row.setAttribute('aria-expanded', String(isExpanded));
        row.tabIndex = 0;
        row.style.paddingLeft = `${8 + depth * 16}px`;
        row.title = toRelPath(item.path) || item.path;
        row.draggable = true;
        row.ondragstart = (e) => {
          e.dataTransfer?.setData?.('application/x-myide-study-path', item.path);
          // 同时写文本路径给 AI 面板引用；copyMove 防止面板设 copy 时被源端 move 卡死 drop。
          e.dataTransfer?.setData?.('text/myide-path', item.path);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
        };
        if (isDir) {
          row.ondragover = (e) => {
            if (e.dataTransfer?.types?.includes('application/x-myide-study-path') || e.dataTransfer?.files?.length) {
              e.preventDefault();
              e.stopPropagation();
              row.classList.add('drop-target');
              if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.files?.length ? 'copy' : 'move';
            }
          };
          row.ondragleave = () => { row.classList.remove('drop-target'); };
          row.ondrop = (e) => {
            row.classList.remove('drop-target');
            const internalPath = e.dataTransfer?.getData?.('application/x-myide-study-path') || '';
            const extFiles = [...(e.dataTransfer?.files || [])].map((f) => window.myIDE?.getPathForFile?.(f) || f.path).filter(Boolean);
            if (internalPath) {
              e.preventDefault();
              e.stopPropagation();
              void moveStudyItem(internalPath, item.path);
            } else if (extFiles.length) {
              e.preventDefault();
              e.stopPropagation();
              void copyExternalIntoStudy(extFiles, item.path);
            }
          };
        }

        const icon = document.createElement('span');
        icon.className = 'study-file-ic';
        icon.innerHTML = studyFileIcon(item, isExpanded);

        const name = document.createElement('span');
        name.className = 'study-file-name';
        name.textContent = item.name;

        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'study-file-more';
        more.title = '更多操作';
        more.setAttribute('aria-label', `${item.name} 更多操作`);
        more.innerHTML = SVG.more;
        more.onclick = (e) => {
          e.stopPropagation();
          fileTreeSelectedPath = item.path;
          syncFileTreeActiveHighlight();
          openStudyItemMenu(item, e.currentTarget);
        };

        if (isDir) {
          const addFileBtn = document.createElement('button');
          addFileBtn.type = 'button';
          addFileBtn.className = 'study-file-act';
          addFileBtn.dataset.action = 'new-file';
          addFileBtn.title = `在「${item.name}」内新建文件`;
          addFileBtn.setAttribute('aria-label', `在 ${item.name} 内新建文件`);
          addFileBtn.innerHTML = SVG.filePlus;
          addFileBtn.onclick = (e) => {
            e.stopPropagation();
            void createStudyFile(item.path);
          };

          const addDirBtn = document.createElement('button');
          addDirBtn.type = 'button';
          addDirBtn.className = 'study-file-act';
          addDirBtn.dataset.action = 'new-dir';
          addDirBtn.title = `在「${item.name}」内新建子目录`;
          addDirBtn.setAttribute('aria-label', `在 ${item.name} 内新建子目录`);
          addDirBtn.innerHTML = SVG.folderPlus;
          addDirBtn.onclick = (e) => {
            e.stopPropagation();
            void createStudyDir(item.path);
          };

          row.append(icon, name, addFileBtn, addDirBtn, more);
        } else {
          row.append(icon, name, more);
        }
        row.onclick = () => {
          fileTreeSelectedPath = item.path;
          if (isDir) {
            if (fileTreeExpanded.has(itemKey)) {
              fileTreeExpanded.delete(itemKey);
              renderFileTree();
            } else {
              fileTreeExpanded.add(itemKey);
              if (!fileTreeCache.has(itemKey)) {
                void ensureFileDirLoaded(item.path);
              }
              renderFileTree();
            }
            return;
          }
          syncFileTreeActiveHighlight();
          void Promise.resolve(window.Viewer?.openFile?.(item.path)).then(() => syncFileTreeActiveHighlight());
        };
        row.onkeydown = (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            row.click();
          } else if (isDir && e.key === 'ArrowRight' && !isExpanded) {
            e.preventDefault();
            row.click();
          } else if (isDir && e.key === 'ArrowLeft' && isExpanded) {
            e.preventDefault();
            row.click();
          }
        };
        row.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          fileTreeSelectedPath = item.path;
          syncFileTreeActiveHighlight();
          openStudyItemMenu(item, e);
        };
        treeWrap.appendChild(row);
        if (isDir && isExpanded) {
          renderDirNodes(item.path, depth + 1);
        }
      }
    };

    renderDirNodes(studyRoot, 0);
    treeWrap.addEventListener('keydown', (e) => {
      const selItem = findStudyTreeItem(fileTreeSelectedPath);
      if (e.key === 'F2' && selItem) {
        e.preventDefault();
        void renameStudyItem(selItem);
      } else if (e.key === 'Delete' && selItem) {
        e.preventDefault();
        void deleteStudyItem(selItem);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selItem) {
        e.preventDefault();
        copyStudyItem(selItem, 'copy');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && selItem) {
        e.preventDefault();
        copyStudyItem(selItem, 'cut');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        const dest = selItem ? (selItem.type === 'dir' ? selItem.path : dirOfPath(selItem.path)) : studyRoot;
        void pasteStudyInto(dest);
      }
    });
    treeWrap.addEventListener('dragover', (e) => {
      if (e.target.closest?.('.study-file-row.is-dir')) return;
      if (e.dataTransfer?.types?.includes('application/x-myide-study-path') || e.dataTransfer?.files?.length) {
        e.preventDefault();
        e.dataTransfer.dropEffect = e.dataTransfer.files?.length ? 'copy' : 'move';
      }
    });
    treeWrap.addEventListener('drop', (e) => {
      if (e.target.closest?.('.study-file-row.is-dir')) return;
      const internalPath = e.dataTransfer?.getData?.('application/x-myide-study-path') || '';
      const extFiles = [...(e.dataTransfer?.files || [])].map((f) => window.myIDE?.getPathForFile?.(f) || f.path).filter(Boolean);
      if (internalPath) {
        e.preventDefault();
        void moveStudyItem(internalPath, studyRoot);
      } else if (extFiles.length) {
        e.preventDefault();
        void copyExternalIntoStudy(extFiles, studyRoot);
      }
    });
    treeWrap.onclick = (e) => {
      if (e.target.closest('.study-file-row')) return;
      if (fileTreeSelectedPath) {
        fileTreeSelectedPath = '';
        syncFileTreeActiveHighlight();
      }
    };
    treeWrap.oncontextmenu = (e) => {
      if (e.target.closest('.study-file-row')) return;
      e.preventDefault();
      e.stopPropagation();
      openStudyItemMenu(null, e);
    };
    subListEl.appendChild(treeWrap);
  }

  function appendHighlightedText(container, text, keyword) {
    const str = String(text || '');
    const kw = String(keyword || '').trim();
    if (!kw) {
      container.textContent = str;
      return 0;
    }
    const lower = str.toLowerCase();
    const needle = kw.toLowerCase();
    let pos = 0;
    let hits = 0;
    while (pos < str.length) {
      const idx = lower.indexOf(needle, pos);
      if (idx < 0) {
        container.appendChild(document.createTextNode(str.slice(pos)));
        break;
      }
      if (idx > pos) {
        container.appendChild(document.createTextNode(str.slice(pos, idx)));
      }
      const mark = document.createElement('mark');
      mark.className = 'study-sub-hit';
      mark.textContent = str.slice(idx, idx + kw.length);
      container.appendChild(mark);
      hits++;
      pos = idx + kw.length;
    }
    return hits;
  }

  function openStudyCtxAtPos(posOrAnchor, items) {
    if (posOrAnchor && typeof posOrAnchor.getBoundingClientRect === 'function') {
      showCtxMenuAt(posOrAnchor, items);
      return;
    }
    const menu = window.App?.resetCtxMenu?.('') || document.getElementById('ctx-menu');
    if (!menu) return;
    if (!window.App?.resetCtxMenu) {
      menu.className = '';
      menu.replaceChildren();
    }
    menu.setAttribute('role', 'menu');
    menu.innerHTML = '';
    for (const it of items) {
      if (it.sep) {
        const sepEl = document.createElement('div');
        sepEl.className = 'ctx-sep';
        menu.appendChild(sepEl);
        continue;
      }
      const btn = document.createElement('div');
      btn.className = 'ctx-item with-icon' + (it.danger ? ' danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = studyCtxIcon(it.icon) + '<span class="ctx-label"></span>';
      btn.querySelector('.ctx-label').textContent = it.label;
      btn.onclick = (e) => {
        e.stopPropagation();
        menu.classList.add('hidden');
        scheduleDockSync();
        void it.act?.();
      };
      menu.appendChild(btn);
    }
    menu.classList.remove('hidden');
    const x = Number(posOrAnchor?.clientX) || 20;
    const y = Number(posOrAnchor?.clientY) || 20;
    const w = menu.offsetWidth || 184;
    const h = menu.offsetHeight || 160;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + 'px';
    scheduleDockSync();
  }

  function renderPlaylistList() {
    if (!playlist.videos.length && !playlist.folders.length) {
      const empty = document.createElement('div');
      empty.className = 'study-sub-empty';
      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = SVG.video;
      if (iconWrap.firstChild) empty.appendChild(iconWrap.firstChild);

      const title = document.createElement('div');
      title.className = 'study-sub-empty-title';
      title.textContent = '专题清单暂无视频';

      const desc = document.createElement('div');
      desc.className = 'study-sub-empty-desc';
      desc.textContent = '点击右上角 + 添加视频，或点文件夹图标新建分组';

      empty.append(title, desc);
      subListEl.appendChild(empty);
      return;
    }

    const curId = activeVideoId();
    const folderIds = new Set(playlist.folders.map((f) => f.id));

    const openVideoMenu = (v, anchorOrEvent) => {
      const items = [
        { icon: 'rename', label: '重命名', act: () => { editingVideoId = v.id; renderSubList(); } },
      ];
      if (playlist.folders.length) {
        items.push({ sep: true });
        if (v.folderId) {
          items.push({ icon: 'folder', label: '移出到根目录', act: () => { void moveVideoToFolder(v.id, ''); } });
        }
        for (const f of playlist.folders) {
          if (v.folderId === f.id) continue;
          items.push({ icon: 'folder', label: `移至「${f.name}」`, act: () => { void moveVideoToFolder(v.id, f.id); } });
        }
      }
      items.push({ sep: true });
      items.push({ icon: 'trash', label: '从清单移除', danger: true, act: () => { void removeVideo(v.id); } });
      openStudyCtxAtPos(anchorOrEvent, items);
    };

    const openFolderMenu = (f, anchorOrEvent) => {
      const items = [
        { icon: 'file', label: '添加视频到此文件夹', act: () => { openAddVideoModal({ folderId: f.id }); } },
        { icon: 'rename', label: '重命名文件夹', act: () => { editingFolderId = f.id; renderSubList(); } },
        { sep: true },
        { icon: 'trash', label: '删除文件夹（保留视频）', danger: true, act: () => { void deleteVideoFolder(f.id); } },
      ];
      openStudyCtxAtPos(anchorOrEvent, items);
    };

    const createVideoRow = (v, nested = false) => {
      const isAct = v.id === curId;
      const row = document.createElement('div');
      row.className = 'study-pl-item' + (isAct ? ' active' : '') + (nested ? ' is-nested' : '');
      row.dataset.videoId = v.id;
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.draggable = editingVideoId !== v.id;

      row.ondragstart = (e) => {
        e.dataTransfer?.setData?.('application/x-myide-study-video-id', v.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      };

      const curSec = isAct ? Math.round(state.currentTime || 0) : Math.round(v.lastTime || 0);
      const durSec = isAct && state.duration > 0 ? Math.round(state.duration) : Math.round(v.duration || 0);
      const cueCnt = isAct ? state.cues.length : (v.cueCount || 0);
      const outCnt = isAct ? state.outline.length : (v.outlineCount || 0);

      const tooltipParts = [v.title || v.url || v.path || '未命名视频', v.mode === 'bilibili' ? 'B站' : '本地'];
      if (durSec > 0) tooltipParts.push(`${formatTime(curSec)} / ${formatTime(durSec)}`);
      if (cueCnt > 0) tooltipParts.push(`${cueCnt} 字幕`);
      if (outCnt > 0) tooltipParts.push(`${outCnt} 章`);
      row.title = tooltipParts.join(' · ');

      const thumb = document.createElement('div');
      const safeCover = normalizeCoverUrl(v.cover);
      thumb.className = 'study-pl-thumb' + (safeCover ? ' has-cover' : '');
      const fallback = document.createElement('span');
      fallback.className = 'study-pl-thumb-fallback';
      fallback.innerHTML = SVG.video;
      thumb.appendChild(fallback);
      if (safeCover) {
        const img = document.createElement('img');
        img.className = 'study-pl-cover';
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.src = safeCover;
        img.onerror = () => {
          img.remove();
          thumb.classList.remove('has-cover');
        };
        thumb.appendChild(img);
      }
      if (isAct) {
        const badge = document.createElement('span');
        badge.className = 'study-pl-play-badge';
        badge.innerHTML = SVG.play;
        thumb.appendChild(badge);
      }
      if (durSec > 0 && curSec > 0 && curSec < durSec) {
        const pct = Math.max(2, Math.min(100, Math.round((curSec / durSec) * 100)));
        const bar = document.createElement('div');
        bar.className = 'study-pl-progress';
        const fill = document.createElement('span');
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        thumb.appendChild(bar);
      }

      const main = document.createElement('div');
      main.className = 'study-pl-main';

      if (editingVideoId === v.id) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'study-pl-rename-input';
        input.value = v.title || '';
        input.setAttribute('aria-label', '重命名视频');
        let settled = false;
        const commit = () => {
          if (settled) return;
          settled = true;
          void renameVideo(v.id, input.value);
        };
        const cancel = () => {
          if (settled) return;
          settled = true;
          editingVideoId = '';
          renderSubList();
        };
        input.onclick = (e) => e.stopPropagation();
        input.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        };
        input.onblur = commit;
        main.appendChild(input);
        setTimeout(() => { try { input.focus(); input.select(); } catch {} }, 0);
      } else {
        const title = document.createElement('span');
        title.className = 'study-pl-title';
        title.textContent = v.title || v.url || v.path || '未命名视频';
        main.appendChild(title);
      }

      const foot = document.createElement('div');
      foot.className = 'study-pl-foot';

      const timeLabel = durSec > 0
        ? (curSec > 0 && curSec < durSec ? `${formatTime(curSec)} / ${formatTime(durSec)}` : formatTime(durSec))
        : (curSec > 0 ? formatTime(curSec) : '');
      const timeEl = document.createElement('span');
      timeEl.className = 'study-pl-time';
      timeEl.textContent = timeLabel;
      foot.appendChild(timeEl);

      const acts = document.createElement('div');
      acts.className = 'study-pl-acts';
      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'study-pl-act';
      renBtn.title = '重命名';
      renBtn.setAttribute('aria-label', `重命名 ${v.title || v.id.toUpperCase()}`);
      renBtn.innerHTML = SVG.edit;
      renBtn.onclick = (e) => {
        e.stopPropagation();
        editingVideoId = v.id;
        renderSubList();
      };
      acts.appendChild(renBtn);

      if (playlist.folders.length) {
        const moveBtn = document.createElement('button');
        moveBtn.type = 'button';
        moveBtn.className = 'study-pl-act';
        moveBtn.title = '移至文件夹';
        moveBtn.setAttribute('aria-label', '移至文件夹');
        moveBtn.innerHTML = SVG.folder;
        moveBtn.onclick = (e) => {
          e.stopPropagation();
          const items = [];
          if (v.folderId) items.push({ icon: 'folder', label: '移出到根目录', act: () => { void moveVideoToFolder(v.id, ''); } });
          for (const f of playlist.folders) {
            if (v.folderId === f.id) continue;
            items.push({ icon: 'folder', label: f.name, act: () => { void moveVideoToFolder(v.id, f.id); } });
          }
          if (items.length) showCtxMenuAt(e.currentTarget, items);
        };
        acts.appendChild(moveBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'study-pl-act is-del';
      delBtn.title = '从清单移除';
      delBtn.setAttribute('aria-label', `移除 ${v.title || v.id.toUpperCase()}`);
      delBtn.innerHTML = SVG.clear;
      delBtn.onclick = (e) => {
        e.stopPropagation();
        void removeVideo(v.id);
      };
      acts.appendChild(delBtn);
      foot.appendChild(acts);
      main.appendChild(foot);

      row.append(thumb, main);

      row.onclick = () => {
        if (editingVideoId === v.id) return;
        if (activeVideoId() !== v.id) {
          void switchVideo(v.id, { userInitiated: true });
        } else if (v.mode === 'bilibili') {
          void switchVideo(v.id, { forceReload: true, userInitiated: true });
        }
      };
      row.onkeydown = (e) => {
        if (editingVideoId === v.id) return;
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          if (activeVideoId() !== v.id) void switchVideo(v.id, { userInitiated: true });
          else if (v.mode === 'bilibili') void switchVideo(v.id, { forceReload: true, userInitiated: true });
        }
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openVideoMenu(v, e);
      };
      return row;
    };

    const wrap = document.createElement('div');
    wrap.className = 'study-pl-tree';
    wrap.ondragover = (e) => {
      if (e.target.closest?.('.study-pl-folder')) return;
      if (e.dataTransfer?.types?.includes('application/x-myide-study-video-id')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        wrap.classList.add('is-root-drop');
      }
    };
    wrap.ondragleave = (e) => {
      if (e.target === wrap) wrap.classList.remove('is-root-drop');
    };
    wrap.ondrop = (e) => {
      wrap.classList.remove('is-root-drop');
      if (e.target.closest?.('.study-pl-folder')) return;
      const vid = e.dataTransfer?.getData?.('application/x-myide-study-video-id') || '';
      if (vid) {
        e.preventDefault();
        void moveVideoToFolder(vid, '');
      }
    };

    for (const f of playlist.folders) {
      const members = playlist.videos.filter((v) => v.folderId === f.id);
      const isExpanded = !f.collapsed;
      const folderRow = document.createElement('div');
      folderRow.className = 'study-pl-folder' + (isExpanded ? ' is-expanded' : '');
      folderRow.dataset.folderId = f.id;
      folderRow.setAttribute('role', 'button');
      folderRow.setAttribute('aria-expanded', String(isExpanded));
      folderRow.tabIndex = 0;

      folderRow.ondragover = (e) => {
        if (e.dataTransfer?.types?.includes('application/x-myide-study-video-id')) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          folderRow.classList.add('drop-target');
        }
      };
      folderRow.ondragleave = () => { folderRow.classList.remove('drop-target'); };
      folderRow.ondrop = (e) => {
        folderRow.classList.remove('drop-target');
        const vid = e.dataTransfer?.getData?.('application/x-myide-study-video-id') || '';
        if (vid) {
          e.preventDefault();
          e.stopPropagation();
          void moveVideoToFolder(vid, f.id);
        }
      };

      const ic = document.createElement('span');
      ic.className = 'study-pl-folder-ic';
      ic.innerHTML = isExpanded ? SVG.folderOpen : SVG.folder;

      const nameWrap = document.createElement('div');
      nameWrap.className = 'study-pl-main';
      if (editingFolderId === f.id) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'study-pl-rename-input';
        input.value = f.name || '';
        input.setAttribute('aria-label', '重命名文件夹');
        let settled = false;
        const commit = () => {
          if (settled) return;
          settled = true;
          void renameVideoFolder(f.id, input.value);
        };
        const cancel = () => {
          if (settled) return;
          settled = true;
          editingFolderId = '';
          renderSubList();
        };
        input.onclick = (e) => e.stopPropagation();
        input.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        };
        input.onblur = commit;
        nameWrap.appendChild(input);
        setTimeout(() => { try { input.focus(); input.select(); } catch {} }, 0);
      } else {
        const nameEl = document.createElement('span');
        nameEl.className = 'study-pl-folder-name';
        nameEl.textContent = f.name;
        nameWrap.appendChild(nameEl);
      }

      const right = document.createElement('div');
      right.className = 'study-pl-right';
      const cntEl = document.createElement('span');
      cntEl.className = 'study-pl-folder-cnt';
      cntEl.textContent = String(members.length);
      right.appendChild(cntEl);

      const acts = document.createElement('div');
      acts.className = 'study-pl-acts';
      const addInBtn = document.createElement('button');
      addInBtn.type = 'button';
      addInBtn.className = 'study-pl-act';
      addInBtn.title = `添加视频到「${f.name}」`;
      addInBtn.setAttribute('aria-label', `添加视频到 ${f.name}`);
      addInBtn.innerHTML = SVG.plus;
      addInBtn.onclick = (e) => { e.stopPropagation(); openAddVideoModal({ folderId: f.id }); };

      const renFBtn = document.createElement('button');
      renFBtn.type = 'button';
      renFBtn.className = 'study-pl-act';
      renFBtn.title = '重命名文件夹';
      renFBtn.setAttribute('aria-label', `重命名文件夹 ${f.name}`);
      renFBtn.innerHTML = SVG.edit;
      renFBtn.onclick = (e) => { e.stopPropagation(); editingFolderId = f.id; renderSubList(); };

      const delFBtn = document.createElement('button');
      delFBtn.type = 'button';
      delFBtn.className = 'study-pl-act is-del';
      delFBtn.title = '删除文件夹（保留视频）';
      delFBtn.setAttribute('aria-label', `删除文件夹 ${f.name}`);
      delFBtn.innerHTML = SVG.clear;
      delFBtn.onclick = (e) => { e.stopPropagation(); void deleteVideoFolder(f.id); };

      acts.append(addInBtn, renFBtn, delFBtn);
      right.appendChild(acts);

      folderRow.append(ic, nameWrap, right);
      folderRow.onclick = () => {
        if (editingFolderId === f.id) return;
        void toggleVideoFolder(f.id);
      };
      folderRow.onkeydown = (e) => {
        if (editingFolderId === f.id) return;
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          void toggleVideoFolder(f.id);
        }
      };
      folderRow.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openFolderMenu(f, e);
      };
      wrap.appendChild(folderRow);

      if (isExpanded) {
        if (members.length) {
          for (const mv of members) {
            wrap.appendChild(createVideoRow(mv, true));
          }
        } else {
          const emptyHint = document.createElement('div');
          emptyHint.className = 'study-pl-folder-empty';
          emptyHint.textContent = '拖入视频或点右侧 + 添加';
          wrap.appendChild(emptyHint);
        }
      }
    }

    const rootVideos = playlist.videos.filter((v) => !v.folderId || !folderIds.has(v.folderId));
    for (const v of rootVideos) {
      wrap.appendChild(createVideoRow(v, false));
    }
    subListEl.appendChild(wrap);
  }

  function renderSubtitleEmptyState(kw) {
    const empty = document.createElement('div');
    empty.className = 'study-sub-empty';

    const iconWrap = document.createElement('span');
    iconWrap.innerHTML = SVG.subtitle;
    if (iconWrap.firstChild) empty.appendChild(iconWrap.firstChild);

    const title = document.createElement('div');
    title.className = 'study-sub-empty-title';
    const desc = document.createElement('div');
    desc.className = 'study-sub-empty-desc';
    const acts = document.createElement('div');
    acts.className = 'study-sub-empty-acts';

    if (state.subView === 'outline') {
      if (state.outline.length > 0 && kw) {
        title.textContent = '未搜索到匹配的章节大纲';
        desc.textContent = `关键词「${kw}」暂无匹配章节`;
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'study-mini-btn';
        clearBtn.textContent = '清空搜索';
        clearBtn.onclick = () => clearSubtitleSearch();
        acts.appendChild(clearBtn);
      } else if (state.cues.length > 0) {
        title.textContent = '尚未生成课程章节大纲';
        desc.textContent = '可由 AI 总结章节大纲并自动同步到这里，或先快速按时间分段';
        const aiOutBtn = document.createElement('button');
        aiOutBtn.type = 'button';
        aiOutBtn.className = 'study-mini-btn';
        aiOutBtn.textContent = 'AI 总结章节大纲';
        aiOutBtn.onclick = () => { void askAi('outline'); };

        const quickBtn = document.createElement('button');
        quickBtn.type = 'button';
        quickBtn.className = 'study-mini-btn';
        quickBtn.textContent = '快速时间分段';
        quickBtn.onclick = () => { void generateQuickOutline(); };
        acts.append(aiOutBtn, quickBtn);
      } else {
        title.textContent = '暂无字幕可供总结';
        desc.textContent = '请先获取或导入字幕，再生成章节大纲';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'study-mini-btn';
        backBtn.textContent = '去获取字幕';
        backBtn.onclick = () => setSubView('cues');
        acts.appendChild(backBtn);
      }
      empty.append(title, desc, acts);
      return empty;
    }

    if (state.cues.length > 0 && kw) {
      title.textContent = '未搜索到匹配的字幕片段';
      desc.textContent = `关键词「${kw}」暂无匹配项`;
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'study-mini-btn';
      clearBtn.textContent = '清空搜索';
      clearBtn.onclick = () => clearSubtitleSearch();
      acts.appendChild(clearBtn);
    } else if (state.mode === 'bilibili') {
      if (subTranscribing) {
        const pct = Math.max(0, Math.min(100, Number(transcribeProgress?.progress) || 0));
        title.textContent = '正在语音转写 B 站字幕';
        desc.textContent = transcribeProgress?.message || '正在处理音频并转写…';
        const progWrap = document.createElement('div');
        progWrap.className = 'study-asr-progress';
        progWrap.innerHTML = `<div class="study-asr-progress-track"><div class="study-asr-progress-bar" style="width:${pct}%"></div></div><span class="study-asr-progress-pct">${pct}%</span>`;
        empty.append(title, desc, progWrap);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'study-mini-btn';
        cancelBtn.textContent = '取消转写';
        cancelBtn.onclick = () => { void cancelTranscribe(); };
        acts.append(cancelBtn);
        empty.append(acts);
        return empty;
      }

      title.textContent = lastSubError ? '未能获取 B 站字幕' : '尚无 B 站字幕';
      desc.textContent = lastSubError?.message || '可提取当前 B 站字幕、使用语音转写生成字幕，或打开内置浏览器登录';
      if (lastSubError) desc.classList.add('is-error');

      const fetchBtn = document.createElement('button');
      fetchBtn.type = 'button';
      fetchBtn.className = 'study-mini-btn';
      fetchBtn.textContent = subFetching ? '提取中…' : '提取 B 站字幕';
      fetchBtn.disabled = subFetching;
      fetchBtn.onclick = () => { void fetchBilibiliSubtitles(); };

      const asrBtn = document.createElement('button');
      asrBtn.type = 'button';
      asrBtn.className = 'study-mini-btn';
      asrBtn.textContent = lastSubError?.needsAsrSetup ? '去配置语音转写' : '语音转写字幕';
      asrBtn.onclick = () => {
        if (lastSubError?.needsAsrSetup) openAsrSettings();
        else void transcribeSubtitles();
      };

      const browserBtn = document.createElement('button');
      browserBtn.type = 'button';
      browserBtn.className = 'study-mini-btn';
      browserBtn.textContent = '打开内置浏览器';
      browserBtn.onclick = () => { openBuiltinBrowser(); };

      acts.append(fetchBtn, asrBtn, browserBtn);
    } else {
      if (subTranscribing) {
        const pct = Math.max(0, Math.min(100, Number(transcribeProgress?.progress) || 0));
        title.textContent = '正在语音转写本地视频字幕';
        desc.textContent = transcribeProgress?.message || '正在读取媒体并转写…';
        const progWrap = document.createElement('div');
        progWrap.className = 'study-asr-progress';
        progWrap.innerHTML = `<div class="study-asr-progress-track"><div class="study-asr-progress-bar" style="width:${pct}%"></div></div><span class="study-asr-progress-pct">${pct}%</span>`;
        empty.append(title, desc, progWrap);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'study-mini-btn';
        cancelBtn.textContent = '取消转写';
        cancelBtn.onclick = () => { void cancelTranscribe(); };
        acts.append(cancelBtn);
        empty.append(acts);
        return empty;
      }

      title.textContent = lastSubError ? '语音转写未完成' : '尚无同步字幕';
      desc.textContent = lastSubError?.message || '支持导入 .srt / .vtt / JSON 字幕，或使用语音转写生成字幕';
      if (lastSubError) desc.classList.add('is-error');

      const importBtn = document.createElement('button');
      importBtn.type = 'button';
      importBtn.className = 'study-mini-btn';
      importBtn.textContent = '导入字幕';
      importBtn.onclick = () => { void importSubtitleFile(); };

      const asrBtn = document.createElement('button');
      asrBtn.type = 'button';
      asrBtn.className = 'study-mini-btn';
      asrBtn.textContent = lastSubError?.needsAsrSetup ? '去配置语音转写' : '语音转写字幕';
      asrBtn.onclick = () => {
        if (lastSubError?.needsAsrSetup) openAsrSettings();
        else void transcribeSubtitles();
      };

      const whisperBtn = document.createElement('button');
      whisperBtn.type = 'button';
      whisperBtn.className = 'study-mini-btn';
      whisperBtn.textContent = 'AI 调 Whisper 转写';
      whisperBtn.onclick = () => { void askAi('whisper'); };

      acts.append(importBtn, asrBtn, whisperBtn);
    }

    empty.append(title, desc, acts);
    return empty;
  }

  function renderOutlineList(rawFilter, kw) {
    if (!state.outline.length) {
      subListEl.appendChild(renderSubtitleEmptyState(rawFilter));
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'study-outline-bar';
    const badge = document.createElement('span');
    badge.className = 'study-outline-badge';
    badge.textContent = state.outlineSource === 'ai' ? 'AI 章节大纲' : '自动时间分段';

    const acts = document.createElement('div');
    acts.className = 'study-outline-acts';
    const regenBtn = document.createElement('button');
    regenBtn.type = 'button';
    regenBtn.className = 'study-mini-btn';
    regenBtn.textContent = 'AI 提炼';
    regenBtn.title = '让 AI 总结生成精细章节大纲';
    regenBtn.onclick = () => { void askAi('outline'); };

    const openDocBtn = document.createElement('button');
    openDocBtn.type = 'button';
    openDocBtn.className = 'study-mini-btn';
    openDocBtn.textContent = '打开文档';
    openDocBtn.title = '保存为独立大纲 Markdown 文档并在编辑器中打开（含 Mermaid 脉络图与速览表）';
    openDocBtn.onclick = () => { void openOutlineDoc(); };

    const toNoteBtn = document.createElement('button');
    toNoteBtn.type = 'button';
    toNoteBtn.className = 'study-mini-btn';
    toNoteBtn.textContent = '写入笔记';
    toNoteBtn.title = '将大纲写入当前笔记';
    toNoteBtn.onclick = () => { void insertOutlineIntoNotes(); };

    acts.append(regenBtn, openDocBtn, toNoteBtn);
    bar.append(badge, acts);
    subListEl.appendChild(bar);

    const activeIdx = findActiveOutlineIndex(state.currentTime);
    let shown = 0;
    for (let i = 0; i < state.outline.length; i++) {
      const sec = state.outline[i];
      const hay = `${sec.title} ${sec.summary} ${(sec.keywords || []).join(' ')}`.toLowerCase();
      if (kw && !hay.includes(kw)) continue;
      shown++;

      const card = document.createElement('div');
      card.className = 'study-outline-card' + (i === activeIdx ? ' active' : '');
      card.dataset.idx = String(i);
      card.dataset.from = String(sec.from);

      const head = document.createElement('div');
      head.className = 'study-outline-card-head';
      const range = document.createElement('span');
      range.className = 'study-outline-range';
      range.textContent = `${formatTime(sec.from)}–${formatTime(sec.to)}`;
      const titleEl = document.createElement('span');
      titleEl.className = 'study-outline-title';
      appendHighlightedText(titleEl, sec.title, rawFilter);
      head.append(range, titleEl);

      card.appendChild(head);
      if (sec.summary) {
        const sumEl = document.createElement('div');
        sumEl.className = 'study-outline-sum';
        appendHighlightedText(sumEl, sec.summary, rawFilter);
        card.appendChild(sumEl);
      }

      const foot = document.createElement('div');
      foot.className = 'study-outline-foot';
      const kwsEl = document.createElement('div');
      kwsEl.className = 'study-outline-kws';
      for (const k of (sec.keywords || []).slice(0, 4)) {
        const chip = document.createElement('span');
        chip.className = 'study-outline-kw';
        chip.textContent = k;
        kwsEl.appendChild(chip);
      }

      const cardActs = document.createElement('span');
      cardActs.className = 'study-cue-acts';
      const jumpSubBtn = document.createElement('button');
      jumpSubBtn.type = 'button';
      jumpSubBtn.className = 'study-cue-act';
      jumpSubBtn.textContent = '看字幕';
      jumpSubBtn.onclick = (e) => {
        e.stopPropagation();
        setSubView('cues');
        void seek(sec.from);
      };
      const quoteBtn = document.createElement('button');
      quoteBtn.type = 'button';
      quoteBtn.className = 'study-cue-act';
      quoteBtn.textContent = '插笔记';
      quoteBtn.onclick = (e) => {
        e.stopPropagation();
        const secFloor = Math.floor(sec.from);
        const label = formatTime(secFloor);
        void writeNoteWithVideoSync(
          (boundInfo) => `### ${formatSeekLink(secFloor, label, boundInfo)} ${sec.title}\n\n${sec.summary || ''}`.trim(),
          { openInEditor: false }
        ).then((res) => { if (res?.ok) setStatus(`已写入章节 ${label}`); });
      };
      cardActs.append(jumpSubBtn, quoteBtn);
      foot.append(kwsEl, cardActs);
      card.appendChild(foot);

      card.onclick = () => { void seek(sec.from); };
      subListEl.appendChild(card);
    }

    if (!shown) {
      subListEl.replaceChildren(renderSubtitleEmptyState(rawFilter));
    }
  }

  function renderSubList() {
    if (!subListEl || typeof document === 'undefined' || !subListEl.isConnected) return;
    subListEl.replaceChildren();

    if (state.subView === 'videos') {
      renderPlaylistList();
      syncFollowPill();
      return;
    }

    if (state.subView === 'files') {
      renderFileTree();
      syncFollowPill();
      return;
    }

    const rawFilter = String(state.filter || '').trim();
    const kw = rawFilter.toLowerCase();

    if (state.subView === 'outline') {
      renderOutlineList(rawFilter, kw);
      syncFollowPill();
      return;
    }

    const activeIdx = findActiveCueIndex(state.currentTime);
    let shown = 0;

    for (let i = 0; i < state.cues.length; i++) {
      const cue = state.cues[i];
      if (kw && !cue.text.toLowerCase().includes(kw)) continue;
      shown++;
      const row = document.createElement('div');
      row.className = 'study-cue' + (i === activeIdx ? ' active' : '');
      row.dataset.idx = String(i);
      row.dataset.from = String(cue.from);

      const ts = document.createElement('span');
      ts.className = 'study-cue-ts';
      ts.textContent = formatTime(cue.from);

      const txt = document.createElement('span');
      txt.className = 'study-cue-txt';
      appendHighlightedText(txt, cue.text, rawFilter);

      const acts = document.createElement('span');
      acts.className = 'study-cue-acts';
      const quoteBtn = document.createElement('button');
      quoteBtn.type = 'button';
      quoteBtn.className = 'study-cue-act';
      quoteBtn.textContent = '插笔记';
      quoteBtn.onclick = (e) => {
        e.stopPropagation();
        void insertQuoteIntoNotes(cue);
      };
      const askBtn = document.createElement('button');
      askBtn.type = 'button';
      askBtn.className = 'study-cue-act';
      askBtn.textContent = '问AI';
      askBtn.onclick = (e) => {
        e.stopPropagation();
        void seek(cue.from);
        void askAi('explain', { cue });
      };
      acts.append(quoteBtn, askBtn);

      row.append(ts, txt, acts);
      row.onclick = () => {
        autoFollow = true;
        void seek(cue.from);
      };
      subListEl.appendChild(row);
    }

    if (!shown) {
      subListEl.appendChild(renderSubtitleEmptyState(rawFilter));
    }
    syncFollowPill();
  }

  function setSubView(nextView) {
    state.subView = nextView === 'outline' ? 'outline' : (nextView === 'cues' ? 'cues' : (nextView === 'files' ? 'files' : 'videos'));
    saveLocalMeta();
    syncUi();
    renderSubList();
    highlightActiveCue({ forceScroll: true });
    notify();
    if (state.subView === 'outline' && activePlaylistVideo()) {
      void refreshOutlineNow({ silent: true });
    } else if (state.subView === 'files') {
      if (getStudyRoot()) void ensureFileDirLoaded(getStudyRoot());
      pullDocOutlineFromHost();
    }
    return { ok: true, subView: state.subView };
  }

  /* ---------- 学习空间「文件」标签页内置实时「文档大纲」（VS Code 上下分栏） ---------- */
  const docOutlineHeadingKey = (h) => h.key || `${h.line}|${h.text}`;

  function docOutlineChildrenRange(i) {
    const list = docOutlineState.headings;
    const lv = list[i]?.level || 1;
    let j = i + 1;
    while (j < list.length && (list[j]?.level || 1) > lv) j++;
    return [i + 1, j];
  }

  function docOutlineIsHidden(i) {
    const list = docOutlineState.headings;
    let lv = list[i]?.level || 1;
    for (let k = i - 1; k >= 0; k--) {
      const klv = list[k]?.level || 1;
      if (klv < lv) {
        if (docOutlineState.collapsedNodes.has(docOutlineHeadingKey(list[k]))) return true;
        lv = klv;
        if (lv <= 1) break;
      }
    }
    return false;
  }

  function formatDocOutlinePlainText(text, isMd) {
    const s = String(text || '');
    if (!isMd) return s;
    return s
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/~~(.+?)~~/g, '$1');
  }

  function applyDocOutlineHeight(px, { persist = false } = {}) {
    if (!docOutlineEl) return;
    if (docOutlinePanelCollapsed) {
      docOutlineEl.style.flex = '';
      docOutlineEl.style.height = '';
      return;
    }
    if (px === null) {
      docOutlineHeightPx = 0;
      docOutlineEl.style.flex = '';
      docOutlineEl.style.height = '';
      if (persist) {
        try { localStorage.removeItem(DOC_OUTLINE_HEIGHT_KEY); } catch {}
      }
      return;
    }
    const subH = subSectionEl?.clientHeight || 0;
    const maxH = subH > 220 ? Math.max(140, Math.round(subH * 0.65)) : 460;
    const clamped = Math.max(120, Math.min(maxH, Math.round(px)));
    docOutlineHeightPx = clamped;
    docOutlineEl.style.flex = `0 0 ${clamped}px`;
    docOutlineEl.style.height = `${clamped}px`;
    if (persist) {
      try { localStorage.setItem(DOC_OUTLINE_HEIGHT_KEY, String(clamped)); } catch {}
    }
  }

  function setDocOutlineCollapsed(collapsed, { persist = true } = {}) {
    docOutlinePanelCollapsed = !!collapsed;
    if (persist) {
      try { localStorage.setItem(DOC_OUTLINE_COLLAPSED_KEY, docOutlinePanelCollapsed ? '1' : '0'); } catch {}
    }
    syncDocOutlineChrome();
    if (!docOutlinePanelCollapsed) renderDocOutline();
  }

  function syncDocOutlineChrome() {
    const inFiles = state.subView === 'files';
    if (docOutlineEl) {
      docOutlineEl.classList.toggle('hidden', !inFiles);
      docOutlineEl.classList.toggle('is-collapsed', docOutlinePanelCollapsed);
    }
    if (docOutlineResizerEl) {
      docOutlineResizerEl.classList.toggle('hidden', !inFiles || docOutlinePanelCollapsed);
    }
    if (docOutlineHeadEl) {
      docOutlineHeadEl.setAttribute('aria-expanded', String(!docOutlinePanelCollapsed));
    }
    if (docOutlineFilterRowEl) {
      const showFilter = inFiles && !docOutlinePanelCollapsed && docOutlineState.filterOpen && docOutlineState.headings.length > 0;
      docOutlineFilterRowEl.classList.toggle('hidden', !showFilter);
    }
    if (docOutlineFilterBtn) {
      docOutlineFilterBtn.classList.toggle('active', docOutlineState.filterOpen);
      docOutlineFilterBtn.setAttribute('aria-pressed', String(docOutlineState.filterOpen));
    }
    if (inFiles && !docOutlinePanelCollapsed) {
      if (docOutlineHeightPx > 0) applyDocOutlineHeight(docOutlineHeightPx, { persist: false });
      else if (docOutlineEl) {
        docOutlineEl.style.flex = '';
        docOutlineEl.style.height = '';
      }
    } else if (docOutlineEl) {
      docOutlineEl.style.flex = '';
      docOutlineEl.style.height = '';
    }
  }

  function jumpDocOutlineItem(index) {
    const h = docOutlineState.headings[index];
    if (!h) return;
    docOutlineState.activeIdx = index;
    updateDocOutlineActiveDom({ scroll: false });
    if (typeof window.Outline?.controlJump === 'function') {
      void Promise.resolve(window.Outline.controlJump(index)).then((res) => {
        if (res && res.ok === false) fallbackJumpDocOutline(h, index);
      }).catch(() => fallbackJumpDocOutline(h, index));
      return;
    }
    fallbackJumpDocOutline(h, index);
  }

  function fallbackJumpDocOutline(h, index) {
    const tab = docOutlineState.tab || window.Viewer?.activeTab;
    if (h?.key?.startsWith('docx:') && h.docxEl?.isConnected) {
      try { h.docxEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch {}
      return;
    }
    if (tab && typeof window.Viewer?.navigateTo === 'function') {
      void window.Viewer.navigateTo({
        documentId: tab.id,
        path: tab.path,
        revision: tab.editRevision,
        line: h.line,
        headingIndex: index,
        ...(h.key ? { offset: h.from } : {}),
      });
    } else if (Number.isFinite(h?.line) && typeof window.Viewer?.revealLine === 'function') {
      window.Viewer.revealLine(h.line);
    }
  }

  function updateDocOutlineActiveDom({ scroll = true } = {}) {
    if (!docOutlineListEl) return;
    if (isStudyHidden()) {
      pendingDocOutlineRender = true;
      return;
    }
    const rows = docOutlineListEl.querySelectorAll('.study-doc-ol-item');
    let activeRow = null;
    for (const row of rows) {
      const idx = Number(row.dataset.idx);
      const isAct = idx === docOutlineState.activeIdx;
      row.classList.toggle('is-active', isAct);
      row.setAttribute('aria-selected', String(isAct));
      if (isAct) activeRow = row;
    }
    if (scroll && activeRow && state.subView === 'files' && !docOutlinePanelCollapsed) {
      try { activeRow.scrollIntoView({ block: 'nearest' }); } catch {}
    }
  }

  function toggleDocOutlineAll() {
    const list = docOutlineState.headings;
    if (!list.length) return;
    const branchKeys = [];
    for (let i = 0; i < list.length; i++) {
      const [cs, ce] = docOutlineChildrenRange(i);
      if (ce > cs) branchKeys.push(docOutlineHeadingKey(list[i]));
    }
    if (!branchKeys.length) return;
    const allCollapsed = branchKeys.every((k) => docOutlineState.collapsedNodes.has(k));
    if (allCollapsed) {
      docOutlineState.collapsedNodes.clear();
    } else {
      branchKeys.forEach((k) => docOutlineState.collapsedNodes.add(k));
    }
    renderDocOutline();
  }

  function renderDocOutline() {
    if (!docOutlineEl || !docOutlineListEl) return;
    if (isStudyHidden()) {
      pendingDocOutlineRender = true;
      return;
    }
    pendingDocOutlineRender = false;
    const { tab, headings, isMd, isJson, isDocx } = docOutlineState;
    const fileName = tab?.name || (tab?.path ? baseName(tab.path) : '');
    if (docOutlineFileEl) {
      docOutlineFileEl.textContent = fileName;
      docOutlineFileEl.title = tab?.path || fileName;
      docOutlineFileEl.classList.toggle('hidden', !fileName);
    }

    const qRaw = String(docOutlineState.filter || '').trim();
    const q = qRaw.toLowerCase();
    if (docOutlineFilterClearEl) docOutlineFilterClearEl.classList.toggle('hidden', !docOutlineState.filter);

    const hasBranches = headings.some((_h, i) => docOutlineChildrenRange(i)[1] > i + 1);
    if (docOutlineToggleAllBtn) {
      docOutlineToggleAllBtn.classList.toggle('hidden', !hasBranches);
      if (hasBranches) {
        const allCollapsed = headings.every((h, i) => docOutlineChildrenRange(i)[1] <= i + 1 || docOutlineState.collapsedNodes.has(docOutlineHeadingKey(h)));
        docOutlineToggleAllBtn.innerHTML = allCollapsed ? SVG.chevronDown : SVG.chevronUp;
        docOutlineToggleAllBtn.title = allCollapsed ? '展开全部章节' : '折叠全部章节';
        docOutlineToggleAllBtn.setAttribute('aria-label', allCollapsed ? '展开全部章节' : '折叠全部章节');
      }
    }
    if (docOutlineFilterBtn) {
      docOutlineFilterBtn.classList.toggle('hidden', !headings.length);
    }

    syncDocOutlineChrome();
    docOutlineListEl.replaceChildren();

    if (!headings.length) {
      if (docOutlineCountEl) {
        docOutlineCountEl.textContent = '0';
        docOutlineCountEl.dataset.zero = '1';
      }
      const empty = document.createElement('div');
      empty.className = 'study-doc-ol-empty';
      empty.textContent = (isMd || isJson || isDocx)
        ? '当前文档暂无标题'
        : '打开 Markdown / Word / JSON 笔记后显示文档大纲';
      docOutlineListEl.appendChild(empty);
      return;
    }

    const keep = q ? new Set() : null;
    let directHits = 0;
    if (q) {
      headings.forEach((h, i) => {
        const plain = formatDocOutlinePlainText(h.text, isMd);
        if (!plain.toLowerCase().includes(q)) return;
        directHits++;
        keep.add(i);
        let lv = h.level || 1;
        for (let k = i - 1; k >= 0 && lv > 1; k--) {
          if ((headings[k]?.level || 1) < lv) {
            keep.add(k);
            lv = headings[k].level || 1;
          }
        }
      });
    }

    if (docOutlineCountEl) {
      docOutlineCountEl.textContent = q ? `${directHits}/${headings.length}` : String(headings.length);
      docOutlineCountEl.dataset.zero = (q ? directHits : headings.length) > 0 ? '0' : '1';
    }

    if (q && !keep.size) {
      const empty = document.createElement('div');
      empty.className = 'study-doc-ol-empty';
      empty.textContent = `没有匹配「${qRaw}」的标题`;
      docOutlineListEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    const ancestorLevels = [];
    headings.forEach((h, i) => {
      const lv = Math.max(1, Number(h.level) || 1);
      while (ancestorLevels.length && ancestorLevels.at(-1) >= lv) ancestorLevels.pop();
      const depth = ancestorLevels.length;
      ancestorLevels.push(lv);

      if (q && !keep.has(i)) return;
      if (!q && docOutlineIsHidden(i)) return;

      const [cs, ce] = docOutlineChildrenRange(i);
      const hasKids = ce > cs;
      const key = docOutlineHeadingKey(h);
      const isCol = docOutlineState.collapsedNodes.has(key);

      const row = document.createElement('div');
      row.className = `study-doc-ol-item ol-lv-${Math.min(lv, 3)}${i === docOutlineState.activeIdx ? ' is-active' : ''}`;
      row.style.setProperty('--ol-depth', String(depth));
      row.dataset.idx = String(i);
      row.dataset.line = String(h.line || 0);
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(depth + 1));
      row.setAttribute('aria-selected', String(i === docOutlineState.activeIdx));
      if (hasKids) row.setAttribute('aria-expanded', String(!isCol));
      const plain = formatDocOutlinePlainText(h.text, isMd);
      row.title = h.line ? `${plain}（第 ${h.line} 行）` : plain;

      const arrow = document.createElement('span');
      arrow.className = 'study-doc-ol-arrow' + (hasKids ? (isCol ? ' is-closed' : '') : ' is-leaf');
      if (hasKids) {
        arrow.innerHTML = SVG.chevronDown;
        arrow.title = isCol ? '展开子级' : '折叠子级';
        arrow.onclick = (ev) => {
          ev.stopPropagation();
          if (docOutlineState.collapsedNodes.has(key)) docOutlineState.collapsedNodes.delete(key);
          else docOutlineState.collapsedNodes.add(key);
          renderDocOutline();
        };
      }
      row.appendChild(arrow);

      if (!isJson && lv) {
        const badge = document.createElement('span');
        badge.className = 'study-doc-ol-lv';
        badge.textContent = `H${lv}`;
        row.appendChild(badge);
      }

      const textEl = document.createElement('span');
      textEl.className = 'study-doc-ol-txt';
      appendHighlightedText(textEl, plain, qRaw);
      row.appendChild(textEl);

      row.onclick = () => jumpDocOutlineItem(i);
      frag.appendChild(row);
    });
    docOutlineListEl.appendChild(frag);
  }

  function syncDocOutline(payload = {}) {
    const tab = payload?.tab || null;
    const nextDocKey = tab ? `${tab.id || ''}|${tab.path || tab.name || ''}` : '';
    const sameDoc = nextDocKey && nextDocKey === docOutlineState.docKey;
    if (!sameDoc) {
      docOutlineState.filter = '';
      docOutlineState.activeIdx = -1;
      docOutlineState.collapsedNodes.clear();
      if (docOutlineFilterEl) docOutlineFilterEl.value = '';
    }
    docOutlineState.tab = tab;
    docOutlineState.docKey = nextDocKey;
    docOutlineState.headings = Array.isArray(payload?.headings) ? payload.headings.slice() : [];
    docOutlineState.isMd = !!payload?.isMd;
    docOutlineState.isJson = !!payload?.isJson;
    docOutlineState.isDocx = !!payload?.isDocx;

    // 清理失效折叠节点 key
    if (sameDoc && docOutlineState.collapsedNodes.size) {
      const valid = new Set(docOutlineState.headings.map(docOutlineHeadingKey));
      for (const k of [...docOutlineState.collapsedNodes]) {
        if (!valid.has(k)) docOutlineState.collapsedNodes.delete(k);
      }
    }
    if (docOutlineState.activeIdx >= docOutlineState.headings.length) {
      docOutlineState.activeIdx = -1;
    }
    renderDocOutline();
    return { ok: true, count: docOutlineState.headings.length };
  }

  function followDocOutline(line) {
    const list = docOutlineState.headings;
    const numLine = Number(line);
    if (!list.length || !Number.isFinite(numLine)) return false;
    let lo = 0, hi = list.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((Number(list[mid]?.line) || 0) <= numLine) { idx = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (idx < 0 || idx === docOutlineState.activeIdx) return false;
    docOutlineState.activeIdx = idx;
    updateDocOutlineActiveDom({ scroll: true });
    return true;
  }

  function pullDocOutlineFromHost() {
    if (typeof window.Outline?.getSnapshot === 'function') {
      const snap = window.Outline.getSnapshot();
      if (snap && (snap.headings.length || !snap.isMd || !snap.tab?.content)) {
        syncDocOutline(snap);
        return;
      }
    }
    const tab = window.Viewer?.activeTab || null;
    if (!tab) {
      syncDocOutline({ tab: null, headings: [], isMd: false, isJson: false, isDocx: false });
      return;
    }
    const name = tab.name || '';
    const isMd = /\.(md|markdown)$/i.test(name);
    const isJson = /\.json$/i.test(name);
    const isDocx = /\.docx$/i.test(name);
    let list = Array.isArray(window.Outline?.headings) ? window.Outline.headings.slice() : [];
    if (!list.length && isMd && tab.content && typeof window.Outline?.parse === 'function') {
      list = window.Outline.parse(tab.content);
    }
    syncDocOutline({ tab, headings: list, isMd, isJson, isDocx });
  }

  async function generateQuickOutline() {
    if (!state.cues.length) return { ok: false, error: '当前尚无字幕' };
    const vid = syncActiveIntoPlaylist({ touch: true });
    const sections = buildQuickOutlineFromCues(state.cues);
    state.outline = sections;
    state.outlineSource = 'auto';
    state.subView = 'outline';
    if (vid) vid.outlineCount = sections.length;
    await persistOutlineFile(sections, 'auto', vid?.id);
    await persistPlaylistCache();
    syncUi();
    renderSubList();
    highlightActiveCue({ forceScroll: true });
    setStatus(`已按字幕生成 ${sections.length} 个章节分段`);
    notify();
    return { ok: true, count: sections.length, sections };
  }

  function resolveOutlineDocPath() {
    const projRoot = projectRoot();
    const notesAbsPath = resolveTargetNotePath();
    const noteDir = notesAbsPath ? dirOfPath(notesAbsPath) : '';
    const scopeDir = cacheScopeInfo.scopeDir || '';
    const baseDir = noteDir || projRoot || scopeDir;
    if (!baseDir) return '';
    const vidObj = activePlaylistVideo();
    const vidId = vidObj?.id || activeVideoId() || 'v1';
    const slug = sanitizeCourseSlug(state.title || vidId);
    return joinPath(baseDir, `${slug}-大纲.md`);
  }

  function escMermaidLabel(text, maxLen = 40) {
    let cleaned = String(text || '').replace(/\s+/g, ' ').trim();
    if (maxLen > 0 && cleaned.length > maxLen) {
      cleaned = cleaned.slice(0, Math.max(1, maxLen - 1)) + '…';
    }
    return cleaned
      .replace(/"/g, "'")
      .replace(/</g, '‹')
      .replace(/>/g, '›')
      .replace(/`/g, "'")
      .replace(/#/g, '＃');
  }

  function escMdCell(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
  }

  function buildStructuredOutlineMarkdown(boundInfo, { includeTitle = true } = {}) {
    const title = String(state.title || activePlaylistVideo()?.title || activeVideoId() || '课程').trim() || '课程';
    const sourceRef = state.biliUrl || state.sourcePath || '';
    const lines = [];
    if (includeTitle) {
      lines.push(`# ${title} · 课程章节大纲`, '');
      if (sourceRef) lines.push(`> 来源：\`${sourceRef}\``, '');
    } else {
      lines.push('## 课程章节大纲', '');
    }

    if (includeTitle) lines.push('## 课程脉络图', '');
    lines.push('```mermaid', 'flowchart LR', `  ROOT["${escMermaidLabel(title, 36)}"]`);
    for (let i = 0; i < state.outline.length; i++) {
      const sec = state.outline[i];
      const fromSec = Math.floor(sec.from);
      const toSec = Math.floor(sec.to);
      const nodeId = `S${i + 1}`;
      const secTitle = escMermaidLabel(sec.title || `第 ${i + 1} 节`, 26);
      lines.push(`  ${nodeId}["${i + 1}. ${secTitle}<br/>${formatTime(fromSec)}–${formatTime(toSec)}"]`);
      lines.push(`  ROOT --> ${nodeId}`);
      const sum = escMermaidLabel(sec.summary || '', 46);
      if (sum) {
        const detailId = `D${i + 1}`;
        lines.push(`  ${detailId}["${sum}"]`);
        lines.push(`  ${nodeId} --> ${detailId}`);
      }
    }
    lines.push('```', '');

    if (includeTitle) lines.push('## 章节速览表', '');
    lines.push('| 时间段 | 章节 | 核心要点 | 关键词 |', '| --- | --- | --- | --- |');
    for (const sec of state.outline) {
      const fromSec = Math.floor(sec.from);
      const toSec = Math.floor(sec.to);
      const link = formatSeekLink(fromSec, `${formatTime(fromSec)}–${formatTime(toSec)}`, boundInfo);
      const titleCell = escMdCell(sec.title || '—') || '—';
      const sumCell = escMdCell(sec.summary || '—') || '—';
      const kwCell = Array.isArray(sec.keywords) && sec.keywords.length
        ? sec.keywords.map((k) => '`' + escMdCell(k) + '`').filter((k) => k !== '``').join(' ') || '—'
        : '—';
      lines.push(`| ${link} | **${titleCell}** | ${sumCell} | ${kwCell} |`);
    }
    return lines.join('\n');
  }

  async function openOutlineDoc({ forceRegenerate = false } = {}) {
    if (!state.outline.length && state.cues.length) {
      await generateQuickOutline();
    }
    if (!state.outline.length) {
      setStatus('当前没有可保存的大纲');
      return { ok: false, error: '当前没有可保存的大纲' };
    }
    await ensureCacheScope(projectRoot());
    const targetAbs = resolveOutlineDocPath();
    if (!targetAbs) {
      const msg = '请先选择学习目录或打开笔记';
      setStatus(msg);
      return { ok: false, error: msg };
    }

    let existed = false;
    if (!forceRegenerate && window.myIDE?.fs?.readFile) {
      try {
        const existing = await window.myIDE.fs.readFile(targetAbs, 'utf8');
        if (existing && typeof existing.content === 'string' && existing.content.trim() !== '') {
          existed = true;
        }
      } catch {}
    }

    if (!existed) {
      const parentDir = dirOfPath(targetAbs);
      if (parentDir && window.myIDE?.fs?.mkdir) {
        await window.myIDE.fs.mkdir(parentDir);
      }
      const curVid = syncActiveIntoPlaylist({ touch: true });
      const boundInfo = {
        activeId: curVid?.id || activeVideoId() || '',
        videos: playlist.videos,
        notePath: targetAbs,
      };
      const md = buildStructuredOutlineMarkdown(boundInfo, { includeTitle: true });
      const written = await writeTextFileWithVersion(targetAbs, md);
      if (written?.error) {
        setStatus(`保存大纲文档失败：${written.error}`);
        return { ok: false, error: written.error };
      }
      if (getStudyRoot()) {
        void refreshStudyFileTree({ silent: true, invalidateAll: true });
      }
    }

    if (window.Viewer?.openFile) {
      await window.Viewer.openFile(targetAbs);
      syncUi();
      if (state.mode === 'bilibili' && state.biliDock === 'mini') {
        scheduleDockSync();
      }
      const rel = toRelPath(targetAbs) || targetAbs;
      setStatus(existed ? `已打开大纲文档 ${rel}` : `已保存并打开大纲文档 ${rel}`);
      return { ok: true, created: !existed, path: toRelPath(targetAbs), absPath: targetAbs };
    }
    return { ok: false, error: '编辑器视图不可用' };
  }

  async function insertOutlineIntoNotes() {
    if (!state.outline.length) {
      if (state.cues.length) await generateQuickOutline();
      if (!state.outline.length) return { ok: false, error: '当前没有可写入的大纲' };
    }
    const res = await writeNoteWithVideoSync(
      (boundInfo) => buildStructuredOutlineMarkdown(boundInfo, { includeTitle: false }),
      { openInEditor: false }
    );
    if (res.ok) {
      setStatus(`已将章节大纲写入 ${toRelPath(res.notePath)}`);
    }
    return { ok: !!res.ok };
  }

  function clearSubtitleSearch() {
    state.filter = '';
    if (subSearchEl) {
      subSearchEl.value = '';
      subSearchEl.focus();
    }
    if (subClearEl) subClearEl.classList.add('hidden');
    renderSubList();
    highlightActiveCue({ forceScroll: autoFollow });
  }

  function setMode(nextMode) {
    const normalized = nextMode === 'bilibili' ? 'bilibili' : 'local';
    if (state.mode !== normalized) {
      if (centerStageMode) void setCenterStageMode(false);
      if (popoutMode) void setPopoutMode(false, { reason: 'close', skipDockRestore: true });
      stateRevision++;
      if (normalized === 'bilibili' && videoEl && !videoEl.paused) {
        try { videoEl.pause(); } catch {}
        state.paused = true;
      } else if (normalized === 'local') {
        void stopBiliPlaybackNow();
      }
      state.mode = normalized;
      lastSubError = null;
    }
    syncUi();
    renderSubList();
    saveLocalMeta();
    syncBiliPolling();
    scheduleDockSync();
    notify();
    return { ok: true, mode: state.mode };
  }

  /* ---------- 视频 / 字幕 / 链接导入 ---------- */
  async function importLocalVideo(filePathOrPaths, { folderId = '' } = {}) {
    let paths = [];
    if (Array.isArray(filePathOrPaths)) {
      paths = filePathOrPaths.map((p) => String(p || '').trim()).filter(Boolean);
    } else if (typeof filePathOrPaths === 'string' && filePathOrPaths.trim()) {
      paths = [filePathOrPaths.trim()];
    } else {
      if (!window.myIDE?.study?.pickVideo) {
        MI.toast('当前环境不支持选择本地视频', 'err');
        return { ok: false, error: '不支持选择本地视频' };
      }
      const picked = await window.myIDE.study.pickVideo();
      if (Array.isArray(picked)) paths = picked.map((p) => String(p || '').trim()).filter(Boolean);
      else if (typeof picked === 'string' && picked.trim()) paths = [picked.trim()];
      if (!paths.length) return { ok: false, cancelled: true };
    }

    const sorted = [...paths].sort(naturalComparePaths);
    const items = sorted.map((p) => ({
      mode: 'local',
      path: p,
      title: fileStem(p) || '本地视频',
    }));

    const res = await addVideosToPlaylist(items, { activateMode: 'auto', folderId });
    if (!res.ok) return res;
    if (sorted.length === 1) {
      return {
        ok: true,
        sourcePath: state.sourcePath,
        title: state.title,
        cues: state.cues.length,
        added: res.added,
        total: res.total,
        activeId: res.activeId,
      };
    }
    return res;
  }

  async function importSubtitleFile(filePath) {
    let target = String(filePath || '').trim();
    if (!target) {
      if (!window.myIDE?.study?.pickSubtitle) {
        MI.toast('当前环境不支持选择字幕文件', 'err');
        return { ok: false, error: '不支持选择字幕文件' };
      }
      target = await window.myIDE.study.pickSubtitle();
      if (!target) return { ok: false, cancelled: true };
    }
    if (!window.myIDE?.fs?.readFile) return { ok: false, error: '文件读取接口不可用' };
    const res = await window.myIDE.fs.readFile(target, 'utf8');
    if (!res || res.error || typeof res.content !== 'string') {
      MI.toast('读取字幕失败：' + (res?.error || '文件不可读'), 'err');
      return { ok: false, error: res?.error || '读取字幕失败' };
    }
    const ext = target.split('.').pop() || '';
    const cues = parseSubtitleText(res.content, ext);
    if (!cues.length) {
      MI.toast('未解析出有效时间戳字幕（支持 .srt / .vtt / JSON）', 'err');
      return { ok: false, error: '未解析出有效字幕' };
    }
    stateRevision++;
    state.cues = cues;
    state.subtitleSource = target;
    lastSubError = null;
    autoFollow = true;
    lastActiveCueIdx = -1;
    if (!state.duration && cues.at(-1)?.to) state.duration = cues.at(-1).to;
    const vid = syncActiveIntoPlaylist({ touch: true });
    if (vid) {
      await persistTranscriptCache(vid.id, state.cues, state.subtitleSource, state.title);
    }
    await persistPlaylistCache();
    state.subView = 'cues';
    syncUi();
    renderSubList();
    highlightActiveCue({ forceScroll: true });
    setStatus(`已载入 ${cues.length} 段字幕`);
    notify();
    return { ok: true, count: cues.length };
  }

  async function syncFromBilibili({ silent = false, folderId = '' } = {}) {
    if (!window.myIDE?.study?.biliState) {
      if (!silent) MI.toast('B 站同步接口未就绪', 'err');
      return { ok: false, error: 'B 站同步接口未就绪' };
    }
    if (scopeSwitching || (scopeInitialized && normPath(projectRoot()) !== normPath(loadedScopeRoot))) {
      return { ok: false, stale: true };
    }
    const scopeAtStart = activePersistenceScope();
    const seqAtStart = projectLoadSeq;
    const revAtStart = stateRevision;
    const isStaleScope = () => scopeSwitching
      || seqAtStart !== projectLoadSeq
      || stateRevision !== revAtStart
      || normPath(activePersistenceScope()) !== normPath(scopeAtStart);
    const res = await window.myIDE.study.biliState(
      silent ? (state.biliUrl || undefined) : undefined,
      silent ? undefined : { fromBrowser: true }
    );
    if (isStaleScope() || (silent && state.mode !== 'bilibili')) {
      return { ok: false, stale: true };
    }
    if (!res?.ok) {
      biliConnState = res?.errorCode === 'BILI_NOT_OPEN' ? 'no-video' : 'error';
      if (!silent) setStatus(res?.error || '未检测到打开的 B 站视频页');
      syncUi();
      scheduleDockSync();
      return res || { ok: false, error: '未检测到 B 站视频' };
    }
    if (res.loading === true) {
      biliConnState = 'idle';
      syncUi();
      return { ok: true, loading: true };
    }

    const oldKey = biliVideoKey(state.biliUrl);
    const newKey = biliVideoKey(res.url);
    if (!newKey) {
      biliConnState = 'no-video';
      if (!silent) {
        const msg = '当前页面不是具体的 B 站视频页，请先打开视频后再同步';
        setStatus(msg);
        MI.toast?.(msg, 'err');
      }
      syncUi();
      return { ok: false, errorCode: 'NOT_VIDEO_PAGE', error: '当前页面不是具体的 B 站视频页' };
    }
    const cleanTitle = (res.title || '').replace(/_哔哩哔哩_bilibili$/i, '').trim();
    const safeCover = normalizeCoverUrl(res.cover);

    if (!silent) {
      // 从内置浏览器主动同步 B 站视频到学习台时，顺手暂停原浏览器标签页播放避免双声音
      try { await window.myIDE?.browser?.pauseMedia?.({ pauseAllAudible: true }); } catch {}
      // 主动同步当前 B 站页：若尚未在清单则加入清单并激活
      const existing = playlist.videos.find((v) => v.mode === 'bilibili' && videoMatchKey(v) === ('bili:' + newKey));
      if (!existing || playlist.activeId !== existing.id || state.mode !== 'bilibili') {
        await addVideosToPlaylist([{
          mode: 'bilibili',
          url: res.url,
          title: cleanTitle || newKey || res.url,
          duration: res.duration || 0,
          lastTime: res.currentTime || 0,
          ...(safeCover ? { cover: safeCover } : {}),
        }], { activateMode: 'first', folderId, activateBili: true });
      }
      biliActivated = true;
    }

    const switchedVideo = !!(oldKey && newKey && oldKey !== newKey);
    const prevTitle = state.title;
    const prevDur = state.duration;
    if (state.mode !== 'bilibili' && videoEl && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
      state.paused = true;
    }
    state.mode = 'bilibili';
    if (res.url) state.biliUrl = res.url;
    if (cleanTitle) state.title = cleanTitle;
    if (res.hasVideo !== false) {
      if (Number.isFinite(res.currentTime)) state.currentTime = res.currentTime;
      if (Number.isFinite(res.duration) && res.duration > 0) state.duration = res.duration;
      if (typeof res.paused === 'boolean') state.paused = res.paused;
      if (Number.isFinite(res.playbackRate) && res.playbackRate > 0) {
        state.speed = Math.round(res.playbackRate * 100) / 100;
      }
      // 方案 A：B 站音量/静音以原生播放器为准，不再反向覆盖 B 站音量
    }
    biliConnState = res.hasVideo === false ? 'no-video' : (state.paused ? 'paused' : 'linked');
    const isBlackWithAudio = res.hasVideo !== false
      && res.paused === false
      && Number(res.currentTime) > 0.5
      && Number(res.videoWidth || 0) === 0
      && !res.hasCanvas;
    if (isBlackWithAudio) {
      const vKey = newKey || state.biliUrl || 'default';
      if (biliBlackAudioKey !== vKey) {
        biliBlackAudioKey = vKey;
        biliBlackAudioSince = Date.now();
      } else if (Date.now() - biliBlackAudioSince >= 2500) {
        if (!biliCodecHealedKeys.has(vKey)) {
          biliCodecHealedKeys.add(vKey);
          biliBlackAudioSince = Date.now();
          setStatus(res.codecHint || '检测到视频黑屏有声，正在切换 AVC 编码并重绘画面…');
          void window.myIDE?.study?.biliDockRefresh?.({
            healCodec: true,
            currentTime: state.currentTime || 0,
            resumePlaying: !state.paused && biliConnState === 'linked',
          }).catch(() => {});
        } else if (res.codecHint) {
          setStatus(res.codecHint);
        }
      }
    } else {
      biliBlackAudioKey = '';
      biliBlackAudioSince = 0;
    }
    const metaChanged = state.title !== prevTitle || Math.abs((state.duration || 0) - (prevDur || 0)) > 0.5;

    const vid = syncActiveIntoPlaylist({ touch: !silent || switchedVideo || metaChanged });
    let coverChanged = false;
    if (vid && safeCover && (!vid.cover || switchedVideo || vid.cover !== safeCover)) {
      vid.cover = safeCover;
      coverChanged = true;
    }
    if (switchedVideo && vid) {
      const tr = await readVideoTranscript(vid, seqAtStart, scopeAtStart);
      if (isStaleScope()) return { ok: false, stale: true };
      state.cues = tr.found ? tr.cues : [];
      state.subtitleSource = tr.source || '';
      const out = await readVideoOutline(vid, seqAtStart, scopeAtStart);
      if (isStaleScope()) return { ok: false, stale: true };
      state.outline = out.found ? out.sections : [];
      state.outlineSource = out.source || '';
      renderSubList();
    } else if ((metaChanged || coverChanged) && state.subView === 'videos') {
      renderSubList();
    }

    if (isStaleScope()) return { ok: false, stale: true };
    syncUi();
    saveLocalMeta(scopeAtStart);
    if (!silent || switchedVideo || metaChanged || coverChanged) await persistPlaylistCache(scopeAtStart);
    if (popoutMode && switchedVideo && state.title) {
      try { void window.myIDE?.study?.popoutSync?.({ source: 'main', title: state.title, biliUrl: state.biliUrl }); } catch {}
    }
    scheduleDockSync();
    if (!silent) setStatus(`已同步 B 站：${formatTime(state.currentTime)}`);
    notify();
    return { ok: true, ...getState() };
  }

  async function fetchBilibiliSubtitles(urlOverride = '', language = '') {
    if (!window.myIDE?.study?.biliSubtitles) {
      MI.toast('B 站字幕提取接口不可用', 'err');
      return { ok: false, error: 'B 站字幕提取接口不可用' };
    }
    if (subFetching) return { ok: false, busy: true };

    const rawUrl = String(urlOverride || state.biliUrl || '').trim();
    const targetUrl = rawUrl ? normalizeBiliInput(rawUrl) : '';
    subFetching = true;
    lastSubError = null;
    syncUi();
    setStatus('正在提取 B 站字幕…');

    try {
      const res = await window.myIDE.study.biliSubtitles(targetUrl || undefined, language || undefined);
      if (!res?.ok) {
        const msg = res?.error || '提取 B 站字幕失败（请确认内置浏览器已登录且视频含 CC/AI 字幕）';
        lastSubError = { message: msg, errorCode: res?.errorCode || '' };
        if (Array.isArray(res?.languages) && res.languages.length) {
          state.biliLanguages = normalizeLanguages(res.languages);
        }
        setStatus(msg);
        renderSubList();
        MI.toast(msg, 'err');
        return { ok: false, error: msg, errorCode: res?.errorCode };
      }

      const cues = Array.isArray(res.cues) && res.cues.length
        ? res.cues
        : parseSubtitleText(res.text || '', '');
      if (!cues.length) {
        lastSubError = { message: '未获取到有效字幕条目', errorCode: 'SUBTITLE_EMPTY' };
        setStatus(lastSubError.message);
        renderSubList();
        return { ok: false, error: lastSubError.message };
      }

      stateRevision++;
      state.mode = 'bilibili';
      if (res.video?.url) state.biliUrl = res.video.url;
      else if (targetUrl) state.biliUrl = targetUrl;
      if (res.video?.title) state.title = res.video.title;
      if (Number.isFinite(res.video?.duration) && res.video.duration > 0) state.duration = res.video.duration;
      state.cues = cues;
      state.subtitleSource = res.video?.url || targetUrl || 'bilibili';
      state.biliLanguages = normalizeLanguages(res.languages);
      state.biliLanguage = res.language || language || state.biliLanguages[0]?.id || '';
      lastSubError = null;
      autoFollow = true;
      lastActiveCueIdx = -1;

      const vid = syncActiveIntoPlaylist({ touch: true });
      if (vid) {
        await persistTranscriptCache(vid.id, state.cues, state.subtitleSource, state.title);
        const out = await readVideoOutline(vid, projectLoadSeq);
        if (out.found) {
          state.outline = out.sections;
          state.outlineSource = out.source;
          vid.outlineCount = out.sections.length;
        }
      }
      await persistPlaylistCache();
      if (state.subView === 'videos') state.subView = 'cues';
      syncUi();
      renderSubList();
      highlightActiveCue({ forceScroll: true });
      syncBiliPolling();
      scheduleDockSync();
      setStatus(`已提取 B 站字幕（${cues.length} 段）`);
      notify();
      return { ok: true, count: cues.length, language: state.biliLanguage, languages: state.biliLanguages, video: res.video };
    } finally {
      subFetching = false;
      syncUi();
    }
  }

  function readAsrConfig() {
    const defaults = { endpoint: '', apiKey: '', model: 'faster-whisper-base', language: 'auto', vadFilter: true };
    try {
      const raw = localStorage.getItem('myide-study-asr');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        endpoint: String(parsed?.endpoint || '').trim(),
        apiKey: String(parsed?.apiKey || '').trim(),
        model: String(parsed?.model || 'faster-whisper-base').trim() || 'faster-whisper-base',
        language: String(parsed?.language || 'auto').trim() || 'auto',
        vadFilter: parsed?.vadFilter !== false,
      };
    } catch {
      return defaults;
    }
  }

  function openAsrSettings() {
    if (typeof window.Settings?.open === 'function') {
      window.Settings.open('asr');
    } else {
      MI.toast('请在「设置 → 语音转写」中配置接口地址', 'err');
    }
  }

  async function cancelTranscribe() {
    if (!subTranscribing || !transcribeTaskId) return { ok: false };
    try {
      return await window.myIDE?.study?.transcribeCancel?.(transcribeTaskId);
    } catch {
      return { ok: false };
    }
  }

  async function transcribeSubtitles(urlOverride = '') {
    if (!window.myIDE?.study?.transcribe) {
      MI.toast('语音转写接口不可用', 'err');
      return { ok: false, error: '语音转写接口不可用' };
    }
    if (subTranscribing) return { ok: false, busy: true };

    const cfg = readAsrConfig();
    if (!cfg.endpoint) {
      const msg = '尚未配置语音转写服务地址，请先在「设置 → 语音转写」中配置';
      lastSubError = { message: msg, errorCode: 'ASR_NOT_CONFIGURED', needsAsrSetup: true };
      setStatus(msg);
      renderSubList();
      MI.toast(msg, 'err');
      openAsrSettings();
      return { ok: false, error: msg, errorCode: 'ASR_NOT_CONFIGURED' };
    }

    const isBili = state.mode === 'bilibili';
    const rawUrl = String(urlOverride || state.biliUrl || '').trim();
    const targetUrl = isBili ? (rawUrl ? normalizeBiliInput(rawUrl) : '') : '';
    const filePath = !isBili ? String(state.sourcePath || '').trim() : '';
    if (!isBili && !filePath) {
      const msg = '请先打开一个本地视频后再进行语音转写';
      MI.toast(msg, 'err');
      return { ok: false, error: msg, errorCode: 'ASR_FILE_REQUIRED' };
    }

    const taskId = 'asr-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6);
    subTranscribing = true;
    transcribeTaskId = taskId;
    transcribeProgress = { stage: 'fetching_audio', progress: 0, message: '正在准备语音转写…' };
    lastSubError = null;
    if (state.subView === 'videos') state.subView = 'cues';
    syncUi();
    renderSubList();
    setStatus(transcribeProgress.message);

    try {
      const res = await window.myIDE.study.transcribe({
        mode: isBili ? 'bilibili' : 'local',
        url: targetUrl || undefined,
        filePath: filePath || undefined,
        config: cfg,
        taskId,
      });

      if (!res?.ok) {
        if (res?.cancelled) {
          lastSubError = null;
          setStatus('已取消语音转写');
          return { ok: false, cancelled: true, errorCode: 'TRANSCRIBE_CANCELLED' };
        }
        const msg = res?.error || '语音转写失败';
        const needsSetup = res?.errorCode === 'ASR_NOT_CONFIGURED' || res?.errorCode === 'ASR_AUTH_FAILED';
        lastSubError = { message: msg, errorCode: res?.errorCode || '', needsAsrSetup: needsSetup };
        setStatus(msg);
        MI.toast(msg, 'err');
        return { ok: false, error: msg, errorCode: res?.errorCode };
      }

      const cues = Array.isArray(res.cues) ? res.cues : [];
      if (!cues.length) {
        lastSubError = { message: '语音转写未返回有效字幕片段', errorCode: 'ASR_EMPTY' };
        setStatus(lastSubError.message);
        return { ok: false, error: lastSubError.message };
      }

      stateRevision++;
      if (isBili) {
        if (res.video?.url) state.biliUrl = res.video.url;
        else if (targetUrl) state.biliUrl = targetUrl;
        if (res.video?.title) state.title = res.video.title;
        if (Number.isFinite(res.video?.duration) && res.video.duration > 0) state.duration = res.video.duration;
      }
      state.cues = cues;
      state.subtitleSource = 'asr:' + (cfg.model || 'whisper');
      lastSubError = null;
      autoFollow = true;
      lastActiveCueIdx = -1;

      const vid = syncActiveIntoPlaylist({ touch: true });
      if (vid) {
        await persistTranscriptCache(vid.id, state.cues, state.subtitleSource, state.title);
        if (!state.outline.length || state.outlineSource !== 'ai') {
          const sections = buildQuickOutlineFromCues(state.cues);
          if (sections.length) {
            state.outline = sections;
            state.outlineSource = 'auto';
            vid.outlineCount = sections.length;
            await persistOutlineFile(sections, 'auto', vid.id);
          }
        }
      }
      await persistPlaylistCache();
      if (state.subView === 'videos') state.subView = 'cues';
      syncUi();
      renderSubList();
      highlightActiveCue({ forceScroll: true });
      if (isBili) {
        syncBiliPolling();
        scheduleDockSync();
      }
      setStatus(`语音转写完成（${cues.length} 段）`);
      notify();
      return { ok: true, count: cues.length, cues };
    } finally {
      subTranscribing = false;
      transcribeTaskId = '';
      transcribeProgress = null;
      syncUi();
      renderSubList();
    }
  }

  function openBuiltinBrowser(rawUrl = '') {
    const explicit = String(rawUrl || '').trim();
    const fullUrl = normalizeBiliInput(explicit || state.biliUrl) || 'https://www.bilibili.com';
    stateRevision++;
    if (centerStageMode) void setCenterStageMode(false);
    if (popoutMode) void setPopoutMode(false, { reason: 'browser', skipDockRestore: true });
    if (videoEl && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
      state.paused = true;
    }
    state.mode = 'bilibili';
    if (explicit || !state.biliUrl) state.biliUrl = fullUrl;
    lastSubError = null;
    saveLocalMeta();
    if (window.BrowserService?.open) {
      const targetKey = biliVideoKey(fullUrl);
      void window.BrowserService.open(fullUrl, {
        newTab: true,
        fromSpace: 'study',
        reuseMatch: (u) => {
          if (targetKey) return biliVideoKey(u) === targetKey;
          return !explicit && /bilibili\.com/i.test(u || '');
        },
      });
      syncUi();
      syncBiliPolling();
      setStatus('已在浏览器空间打开（左上角可一键返回学习）');
      return { ok: true, url: fullUrl };
    }
    if (window.App?.showTool) {
      window.App.showTool('browser', { preserveSidebar: true });
    }
    syncUi();
    const targetKey = biliVideoKey(fullUrl);
    if (window.BrowserPanel?.tabs && Array.isArray(window.BrowserPanel.tabs)) {
      const tabs = window.BrowserPanel.tabs;
      const active = tabs.find((t) => t.id === window.BrowserPanel.activeTabId);
      const matched = targetKey
        ? tabs.find((t) => biliVideoKey(t.url) === targetKey)
        : (!explicit ? tabs.find((t) => /bilibili\.com/i.test(t.url || '')) : null);
      if (!explicit && matched) {
        if (matched.id !== active?.id) window.BrowserPanel.activateTab?.(matched.id);
      } else if (active && active.url && !/bilibili\.com/i.test(active.url) && window.BrowserPanel.newTab) {
        window.BrowserPanel.newTab(fullUrl);
      } else if (window.BrowserPanel.go) {
        window.BrowserPanel.go(fullUrl);
      }
    } else if (window.BrowserPanel?.go) {
      window.BrowserPanel.go(fullUrl);
    } else if (window.BrowserPanel?.open) {
      window.BrowserPanel.open(fullUrl);
    } else if (window.BrowserPanel?.openUrl) {
      window.BrowserPanel.openUrl(fullUrl);
    }
    syncBiliPolling();
    setStatus('已在内置浏览器主区打开');
    return { ok: true, url: fullUrl };
  }

  function dockBackToCorner() {
    state.biliDock = 'mini';
    try { localStorage.setItem(DOCK_LS_KEY, 'mini'); } catch {}
    if (isBrowserMainActive()) {
      if (window.App?.backToEditor) window.App.backToEditor();
      else window.App?.showTool?.('study');
    }
    syncUi();
    scheduleDockSync();
    setStatus('B 站视频已停靠至左侧小窗');
    notify();
    return { ok: true };
  }

  async function openBilibiliUrl(rawUrl, { inBrowser = false, folderId = '' } = {}) {
    const u = String(rawUrl || state.biliUrl || '').trim();
    if (!u) return { ok: false, error: '请输入 B 站视频地址' };
    const fullUrl = normalizeBiliInput(u);
    if (!inBrowser) {
      // 导入到学习空间播放前先止住内置浏览器后台音视频，防止双声音
      try { await window.myIDE?.browser?.pauseMedia?.({ pauseAllAudible: true }); } catch {}
    }
    const res = await addVideosToPlaylist([{
      mode: 'bilibili',
      url: fullUrl,
      title: biliVideoKey(fullUrl) || fullUrl,
    }], { activateMode: 'first', folderId, activateBili: !inBrowser });
    if (inBrowser) {
      openBuiltinBrowser(fullUrl);
    }
    return { ...res, url: fullUrl, mode: 'bilibili' };
  }

  async function browseBilibiliToPick(rawKeyword = '') {
    const kw = String(rawKeyword || '').trim();
    const targetUrl = kw
      ? `https://search.bilibili.com/all?keyword=${encodeURIComponent(kw)}`
      : 'https://www.bilibili.com';
    if (window.BrowserService?.open) {
      await window.BrowserService.open(targetUrl, {
        newTab: true,
        fromSpace: 'study',
        reuseMatch: kw ? null : (u) => /^https?:\/\/(?:www\.|search\.)?bilibili\.com\/?$/i.test(u || ''),
      });
    } else if (window.BrowserPanel?.open) {
      window.BrowserPanel.open(targetUrl);
    }
    setStatus('在浏览器找到视频后，点顶栏「+ 导入到学习」即可添加');
    return { ok: true, url: targetUrl, keyword: kw };
  }

  function detectVideoInputKind(raw) {
    let val = String(raw || '').trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (!val) return { kind: 'empty', value: '' };
    if (/^file:\/\//i.test(val)) {
      let p = decodeURIComponent(val.replace(/^file:\/+/i, ''));
      if (/^\/[a-zA-Z]:\//.test(p)) p = p.slice(1);
      if (/^[a-zA-Z]:\//.test(p)) p = p.replace(/\//g, '\\');
      else if (!p.startsWith('/')) p = '/' + p;
      return { kind: /\.(srt|vtt|json)$/i.test(p) ? 'subtitle' : 'local', value: p };
    }
    if (/^BV[0-9A-Za-z]{8,14}(?:[/?#]|$)/i.test(val)
      || /^av\d+(?:[/?#]|$)/i.test(val)
      || /^https?:\/\//i.test(val)
      || /^(?:www\.|m\.)?(?:bilibili\.com|b23\.tv)\b/i.test(val)) {
      const normalized = /^av\d+/i.test(val) ? `https://www.bilibili.com/video/${val}` : normalizeBiliInput(val);
      return { kind: 'bilibili', value: normalized };
    }
    if (/^(?:[a-zA-Z]:[\\/]|\\\\|\/|\.\.?[\\/])/.test(val)
      || /\.(mp4|webm|mkv|mov|m4v|avi|flv|ts|ogg)$/i.test(val)) {
      return { kind: 'local', value: val };
    }
    if (/\.(srt|vtt|json)$/i.test(val)) {
      return { kind: 'subtitle', value: val };
    }
    if (/[\\/]/.test(val)) {
      return { kind: 'local', value: val };
    }
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]|$)/i.test(val)) {
      return { kind: 'bilibili', value: normalizeBiliInput(val) };
    }
    return { kind: 'search', value: val };
  }

  async function openVideoInput(rawInput, { folderId = '' } = {}) {
    const detected = detectVideoInputKind(rawInput);
    if (detected.kind === 'empty') {
      setStatus('请输入 B 站链接 / BV 号、关键词，或本地视频路径');
      return { ok: false, error: '请输入视频链接、关键词或本地路径' };
    }
    if (emptyInputEl && emptyInputEl.value) emptyInputEl.value = '';
    if (addInputEl && addInputEl.value) addInputEl.value = '';
    if (addBarOpen) closeAddVideoModal();

    if (detected.kind === 'search') {
      const res = await browseBilibiliToPick(detected.value);
      return { ...res, detectedKind: 'search', mode: state.mode };
    }
    if (detected.kind === 'bilibili') {
      const res = await openBilibiliUrl(detected.value, { folderId });
      return { ...res, detectedKind: 'bilibili', mode: state.mode };
    }
    if (detected.kind === 'subtitle') {
      const res = await importSubtitleFile(resolvePathInProject(detected.value));
      return { ...res, detectedKind: 'subtitle', mode: state.mode };
    }
    const res = await importLocalVideo(resolvePathInProject(detected.value), { folderId });
    return { ...res, detectedKind: 'local', mode: state.mode };
  }

  /* ---------- 播放控制与跨视频跳播 ---------- */
  async function seek(seconds, { pause } = {}) {
    const prevTime = state.currentTime;
    const target = Math.max(0, Number(seconds) || 0);
    state.currentTime = state.duration > 0 ? Math.min(state.duration, target) : target;

    if (state.mode === 'local' && videoEl && state.sourcePath) {
      if (typeof pause === 'boolean') state.paused = pause;
      try {
        videoEl.currentTime = state.currentTime;
        if (popoutMode) {
          if (!videoEl.paused) videoEl.pause();
          void window.myIDE?.study?.popoutSync?.({
            source: 'main',
            currentTime: state.currentTime,
            ...(typeof pause === 'boolean' ? { paused: pause } : {}),
          });
        } else {
          if (pause === true) videoEl.pause();
          else if (pause === false) void videoEl.play?.();
        }
      } catch {}
    } else if (state.mode === 'bilibili') {
      if (!biliActivated && state.biliUrl) {
        // 未激活封面态下点击字幕/大纲/笔记时间戳：直接带 ?t=<sec> + 单次兜底定位激活 B 站视图
        await activateBiliPlayback({ explicitSeek: true });
      } else if (window.myIDE?.study?.biliSeek) {
        // 已激活 B 站视图下仅做单向时间戳跳转，不强行传 pause:false 干扰原生播控
        const res = await window.myIDE.study.biliSeek(
          state.currentTime,
          pause === true ? true : undefined,
          undefined,
          state.biliUrl || undefined,
          false
        );
        if (res && res.ok) {
          if (Number.isFinite(res.currentTime)) state.currentTime = res.currentTime;
          if (Number.isFinite(res.duration) && res.duration > 0) state.duration = res.duration;
          if (typeof res.paused === 'boolean') state.paused = res.paused;
          biliConnState = res.loading ? 'idle' : (state.paused ? 'paused' : 'linked');
        } else if (res && !res.ok) {
          state.currentTime = prevTime;
          if (res.errorCode === 'BILI_NOT_OPEN') biliConnState = 'no-video';
          setStatus(res.error || 'B 站跳转失败');
        }
      }
    }

    const vid = activePlaylistVideo();
    if (vid) vid.lastTime = Math.round(state.currentTime);
    syncUi();
    if (autoFollow) highlightActiveCue({ forceScroll: true });
    saveLocalMeta();
    notify();
    return { ok: true, currentTime: state.currentTime, timeLabel: formatTime(state.currentTime) };
  }

  async function seekRelative(deltaSec) {
    if (state.mode !== 'local') {
      return { ok: true, nativePlayer: true };
    }
    const delta = Number(deltaSec) || 0;
    return seek(Math.max(0, (state.currentTime || 0) + delta));
  }

  async function setPlaybackRate(nextRate) {
    const rate = Math.max(0.25, Math.min(4, Math.round((Number(nextRate) || 1) * 100) / 100));
    state.speed = rate;
    if (state.mode === 'local' && videoEl) {
      videoEl.playbackRate = rate;
      if (popoutMode) {
        try { void window.myIDE?.study?.popoutSync?.({ source: 'main', playbackRate: rate }); } catch {}
      }
      syncUi();
      saveLocalMeta();
      setStatus(`播放倍速：${formatSpeed(state.speed)}`);
      notify();
      return { ok: true, speed: state.speed };
    }
    return { ok: true, nativePlayer: true, speed: state.speed };
  }

  async function togglePlayPause() {
    if (state.mode === 'local' && videoEl && state.sourcePath) {
      if (popoutMode) {
        state.paused = !state.paused;
        if (!videoEl.paused) {
          try { videoEl.pause(); } catch {}
        }
        try { void window.myIDE?.study?.popoutSync?.({ source: 'main', paused: state.paused, currentTime: state.currentTime }); } catch {}
      } else if (videoEl.paused) {
        state.paused = false;
        void videoEl.play?.();
      } else {
        state.paused = true;
        videoEl.pause();
      }
      syncUi();
      notify();
      return { ok: true, paused: state.paused };
    }
    if (state.mode === 'bilibili') {
      if (!biliActivated && state.biliUrl) {
        return activateBiliPlayback();
      }
      return { ok: true, nativePlayer: true };
    }
    return { ok: false, error: '当前没有可播放的视频' };
  }

  async function pauseIfNotPopout() {
    if (popoutMode) return { ok: true, preserved: 'popout' };
    if (state.mode === 'local' && videoEl && state.sourcePath && !videoEl.paused) {
      try { videoEl.pause(); } catch {}
      state.paused = true;
      syncUi();
      notify();
      return { ok: true, paused: true, mode: 'local' };
    }
    if (state.mode === 'bilibili' && state.biliUrl) {
      const needPause = !state.paused || biliDockMounted;
      state.paused = true;
      if (needPause && window.myIDE?.study?.biliSeek) {
        try { await window.myIDE.study.biliSeek(state.currentTime || 0, true, undefined, state.biliUrl); } catch {}
      }
      syncUi();
      notify();
      return { ok: true, paused: true, mode: 'bilibili' };
    }
    return { ok: true, idle: true };
  }

  function toggleMute() {
    const currentlyMuted = state.muted || state.volume <= 0;
    if (currentlyMuted) {
      state.muted = false;
      if (state.volume <= 0) {
        state.volume = lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.6;
      }
    } else {
      if (state.volume > 0) lastNonZeroVolume = state.volume;
      state.muted = true;
    }
    lastLocalAudioEditAt = Date.now();
    applyAudioToVideo();
    if (popoutMode) {
      try { void window.myIDE?.study?.popoutSync?.({ source: 'main', muted: state.muted, volume: state.volume }); } catch {}
    }
    saveAudioPrefs();
    syncUi();
    return { ok: true, muted: state.muted, volume: state.volume };
  }

  function setVolume(val) {
    const v = Math.max(0, Math.min(1, Number(val)));
    if (!Number.isFinite(v)) return { ok: false };
    state.volume = Math.round(v * 100) / 100;
    if (state.volume > 0) {
      lastNonZeroVolume = state.volume;
      if (state.muted) state.muted = false;
    } else {
      state.muted = true;
    }
    lastLocalAudioEditAt = Date.now();
    applyAudioToVideo();
    if (popoutMode) {
      try { void window.myIDE?.study?.popoutSync?.({ source: 'main', muted: state.muted, volume: state.volume }); } catch {}
    }
    saveAudioPrefs();
    syncUi();
    return { ok: true, volume: state.volume, muted: state.muted };
  }

  async function togglePip() {
    if (state.mode !== 'local' || !videoEl || !state.sourcePath) {
      setStatus('画中画仅支持本地视频模式');
      return { ok: false, error: '画中画仅支持本地视频模式' };
    }
    try {
      if (typeof document !== 'undefined' && document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture?.();
        return { ok: true, active: false };
      }
      if (typeof videoEl.requestPictureInPicture === 'function') {
        await videoEl.requestPictureInPicture();
        return { ok: true, active: true };
      }
      setStatus('当前视频状态暂不支持画中画');
      return { ok: false, error: '不支持画中画' };
    } catch (e) {
      setStatus('进入画中画失败：' + (e?.message || '请先播放视频'));
      return { ok: false, error: e?.message || '画中画失败' };
    }
  }

  async function seekFromLink(target) {
    const parsed = parseSeekTarget(target);
    if (!parsed) return { ok: false, error: '无效的时间戳链接' };
    if (window.App?.showTool && window.App.getTool?.() !== 'study') {
      window.App.showTool('study');
    }
    const tryRefreshActiveNoteBinding = async () => {
      const activeTab = window.Viewer?.activeTab;
      if (!activeTab || !isMarkdownFilePath(activeTab.path) || /^remote:\/\//i.test(activeTab.path || '') || activeTab.reader) {
        return;
      }
      try { await onActiveFileChange(activeTab, { force: true }); } catch {}
    };
    if (parsed.videoId) {
      let targetVideo = playlist.videos.find((v) => v.id.toLowerCase() === parsed.videoId)
        || (boundNoteVideos.length ? boundNoteVideos : lastBoundVideos).find((v) => v.id.toLowerCase() === parsed.videoId);
      if (!targetVideo) {
        await tryRefreshActiveNoteBinding();
        targetVideo = playlist.videos.find((v) => v.id.toLowerCase() === parsed.videoId)
          || (boundNoteVideos.length ? boundNoteVideos : lastBoundVideos).find((v) => v.id.toLowerCase() === parsed.videoId);
      }
      if (!targetVideo) {
        const msg = `未找到对应视频源 ${parsed.videoId.toUpperCase()}，请先在学习台打开或绑定对应课程视频`;
        setStatus(`未找到对应视频源 ${parsed.videoId.toUpperCase()}`);
        window.MI?.toast?.(msg, 'err');
        return { ok: false, error: `未找到视频源 ${parsed.videoId}` };
      }
      const curKey = videoMatchKey(buildCurrentVideoDescriptor());
      const targetKey = videoMatchKey(targetVideo);
      if (activeVideoId().toLowerCase() !== targetVideo.id.toLowerCase() || curKey !== targetKey) {
        const switched = await switchVideo(targetVideo.id, { seekTo: parsed.seconds, pause: undefined, userInitiated: true, explicitSeek: true });
        if (switched?.ok) {
          setStatus(`已切换至 ${targetVideo.id.toUpperCase()} 并跳播至 ${formatTime(parsed.seconds)}`);
        }
        return switched;
      }
    } else if (!hasCurrentVideo()) {
      if (!playlist.videos.length) {
        await tryRefreshActiveNoteBinding();
      }
      if (playlist.videos.length) {
        return switchVideo(playlist.videos[0].id, { seekTo: parsed.seconds, pause: undefined, userInitiated: true, explicitSeek: true });
      }
      if (!hasCurrentVideo()) {
        const msg = '当前学习台尚未加载视频';
        setStatus(msg);
        window.MI?.toast?.(msg, 'err');
        return { ok: false, error: msg };
      }
    }
    return seek(parsed.seconds);
  }

  /* ---------- 笔记目标、截帧存 assets/ 与 AI 上下文 ---------- */
  function resolveTargetNotePath() {
    const activeTab = window.Viewer?.activeTab;
    if (
      activeTab
      && isMarkdownFilePath(activeTab.path)
      && !/-大纲\.md$/i.test(String(activeTab.path || '').trim())
      && !/^remote:\/\//i.test(activeTab.path || '')
      && !activeTab.reader
    ) {
      return activeTab.path;
    }
    const root = projectRoot();
    if (root) return joinPath(root, 'notes.md');
    if (activeTab && /-大纲\.md$/i.test(String(activeTab.path || '').trim())) {
      const d = dirOfPath(activeTab.path);
      if (d) return joinPath(d, 'notes.md');
    }
    return '';
  }

  async function captureFrame({ save = true } = {}) {
    const sec = Math.floor(state.currentTime || 0);
    const label = formatTime(sec);
    const safeLabel = label.replace(/:/g, '-');
    let dataUrl = '';

    if (state.mode === 'local' && videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      if (popoutMode && Math.abs((videoEl.currentTime || 0) - state.currentTime) > 0.25) {
        try { videoEl.currentTime = state.currentTime; } catch {}
      }
      const c = document.createElement('canvas');
      const w = Math.min(960, videoEl.videoWidth);
      const h = Math.round(w * videoEl.videoHeight / videoEl.videoWidth);
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(videoEl, 0, 0, w, h);
      dataUrl = c.toDataURL('image/png');
    } else if (state.mode === 'bilibili' && window.myIDE?.study?.biliCapture) {
      const cap = await window.myIDE.study.biliCapture(state.biliUrl || undefined);
      if (cap?.ok && cap.dataUrl) dataUrl = cap.dataUrl;
    }

    if (!dataUrl) {
      return { ok: false, error: '当前未检测到可截取的视频画面（请先加载本地视频或打开 B 站视频页）' };
    }

    let relPath = '';
    let absPath = '';
    if (save && window.myIDE?.fs?.writeBinary) {
      const noteAbs = resolveTargetNotePath();
      const baseDir = noteAbs ? dirOfPath(noteAbs) : (cacheScopeInfo.scopeDir || '');
      if (baseDir) {
        try {
          const assetsDir = noteAbs ? joinPath(baseDir, 'assets') : joinPath(baseDir, 'frames');
          await window.myIDE.fs.mkdir?.(assetsDir);
          const fileName = `frame-${safeLabel}-${Date.now().toString(36).slice(-4)}.png`;
          absPath = joinPath(assetsDir, fileName);
          relPath = noteAbs ? `assets/${fileName}` : toRelPath(absPath);
          const b64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
          await window.myIDE.fs.writeBinary(absPath, b64);
          state.lastFrameRelPath = relPath;
          state.lastFrameAbsPath = absPath;
          state.lastFrameTime = label;
          state.lastFrameDataUrl = dataUrl;
          state.frameCount = (Number(state.frameCount) || 0) + 1;
          saveLocalMeta();
        } catch (e) {
          return { ok: false, error: '保存截帧失败：' + (e?.message || e) };
        }
      }
    }
    syncUi();
    if (save && getStudyRoot()) {
      void refreshStudyFileTree({ silent: true, invalidateAll: true });
    }
    notify();
    return { ok: true, seconds: sec, timeLabel: label, relPath, absPath, dataUrl };
  }

  async function ensureNotesFile({ openInEditor = true, targetAbsOverride = '' } = {}) {
    const targetAbs = String(targetAbsOverride || resolveTargetNotePath()).trim();
    if (!targetAbs) {
      const msg = '请先打开一篇 Markdown 笔记，或先打开项目目录';
      MI.toast(msg, 'err');
      setStatus(msg);
      return '';
    }
    if (window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      let exists = !!findOpenViewerTab(targetAbs);
      if (!exists) {
        try {
          const r = await window.myIDE.fs.readFile(targetAbs, 'utf8');
          exists = !!(r && typeof r.content === 'string');
        } catch {}
      }
      if (!exists) {
        const targetDir = dirOfPath(targetAbs);
        if (targetDir) await window.myIDE.fs.mkdir?.(targetDir);
        const title = state.title || '学习笔记';
        const header = `# ${title}\n\n`;
        await writeTextFileWithVersion(targetAbs, header);
        if (getStudyRoot()) void refreshStudyFileTree({ silent: true, invalidateAll: true });
      }
    }
    if (openInEditor && window.Viewer?.openFile) {
      await window.Viewer.openFile(targetAbs);
      syncUi();
      scheduleDockSync();
    }
    return targetAbs;
  }

  async function writeNoteWithVideoSync(buildSnippet, { openInEditor = true, targetAbsOverride = '' } = {}) {
    const targetAbs = await ensureNotesFile({ openInEditor, targetAbsOverride });
    if (!targetAbs) return { ok: false };
    const read = await readMarkdownTextForNote(targetAbs);
    if (!read.ok) return { ok: false };

    const parsed = parseStudyYaml(read.content);
    let fmChange = null;
    let nextText = read.content;
    let boundInfo = null;

    if (parsed.hasStudy && parsed.videos.length) {
      // 向下兼容：若既有笔记已含 study: Frontmatter，保持其原有字段并无损更新 active/lastTime
      const desc = buildCurrentVideoDescriptor();
      const videos = parsed.videos.map((v) => ({ ...v }));
      let active = parsed.active || (videos[0]?.id || '');
      if (desc) {
        const key = videoMatchKey(desc);
        const existing = key ? videos.find((v) => videoMatchKey(v) === key) : null;
        if (existing) {
          if (desc.title) existing.title = desc.title;
          existing.lastTime = Math.max(0, Math.round(desc.lastTime || 0));
          active = existing.id;
        } else {
          const newId = nextVideoId(videos);
          videos.push({
            id: newId,
            title: desc.title,
            mode: desc.mode,
            ...(desc.mode === 'bilibili' ? { url: desc.url } : { path: desc.path }),
            lastTime: Math.max(0, Math.round(desc.lastTime || 0)),
          });
          active = newId;
        }
      }
      boundInfo = { activeId: active, videos, notePath: targetAbs };
      const fmRes = updateMarkdownStudyFrontmatter(read.content, { active, videos });
      if (fmRes.changed) {
        fmChange = fmRes.change;
        nextText = fmRes.text;
      }
    } else {
      const curVid = syncActiveIntoPlaylist({ touch: true });
      boundInfo = {
        activeId: curVid?.id || activeVideoId() || '',
        videos: playlist.videos,
        notePath: targetAbs,
      };
    }

    const snippet = typeof buildSnippet === 'function' ? String(buildSnippet(boundInfo) || '') : String(buildSnippet || '');
    let suffix = '';
    if (snippet) {
      const eol = nextText.includes('\r\n') ? '\r\n' : '\n';
      const normalizedSnippet = eol === '\r\n' ? snippet.replace(/\r?\n/g, '\r\n') : snippet;
      const sep = !nextText || nextText.endsWith('\n\n') || nextText.endsWith('\r\n\r\n')
        ? ''
        : (nextText.endsWith('\n') ? eol : eol + eol);
      suffix = sep + normalizedSnippet + eol;
      nextText = nextText + suffix;
    }

    if (fmChange || suffix) {
      const written = await applyMarkdownEdit(targetAbs, {
        fmChange,
        appendText: suffix,
        nextText,
      });
      if (!written) return { ok: false };
    }

    if (parsed.hasStudy) {
      const updated = parseStudyYaml(nextText);
      const activeTabPath = window.Viewer?.activeTab?.path;
      if (!activeTabPath || normPath(activeTabPath) === normPath(targetAbs) || normPath(boundNoteAbsPath) === normPath(targetAbs)) {
        applyBoundNoteState(targetAbs, updated.videos, updated.active);
        lastHandledFileKey = normPath(targetAbs);
        lastHandledStudySig = updated.studySig;
      }
    }
    syncUi();
    notify();
    return { ok: true, notePath: targetAbs, boundInfo };
  }

  async function addQuickNote(rawText, { inputEl = quickNoteInputEl } = {}) {
    const text = String(rawText ?? inputEl?.value ?? '').trim();
    if (!text) return { ok: false, error: '请输入速记内容' };
    const sec = Math.max(0, Math.floor(state.currentTime || 0));
    const label = formatTime(sec);
    let writtenLine = '';
    const res = await writeNoteWithVideoSync((boundInfo) => {
      writtenLine = `- ${formatSeekLink(sec, label, boundInfo)} ${text}`;
      return writtenLine;
    }, { openInEditor: false });
    if (!res.ok) return { ok: false, error: '写入笔记失败' };
    if (inputEl) inputEl.value = '';
    if (quickNoteInputEl && inputEl !== quickNoteInputEl) quickNoteInputEl.value = '';
    await persistPlaylistCache();
    setStatus(`已速记 ${label} → ${toRelPath(res.notePath)}`);
    notify();
    return { ok: true, seconds: sec, timeLabel: label, line: writtenLine, notePath: toRelPath(res.notePath) };
  }

  async function insertFrameIntoNotes() {
    const cap = await captureFrame({ save: true });
    if (!cap.ok) {
      MI.toast(cap.error, 'err');
      return cap;
    }
    const cue = state.cues[findActiveCueIndex(cap.seconds)];
    const cueLine = cue ? `> ${cue.text}\n` : '';
    const res = await writeNoteWithVideoSync((boundInfo) => {
      const noteDir = dirOfPath(boundInfo.notePath);
      const imgRef = (noteDir && cap.absPath)
        ? relativePathBetweenDirs(noteDir, cap.absPath)
        : (cap.relPath || '');
      const mdImg = imgRef ? `![关键帧 ${cap.timeLabel}](${imgRef})\n` : '';
      return `### ${formatSeekLink(cap.seconds, cap.timeLabel, boundInfo)} 关键帧记录\n\n${mdImg}${cueLine}`;
    }, { openInEditor: window.App?.getTool?.() !== 'browser' });
    if (res.ok) {
      await persistPlaylistCache();
      setStatus(`已将 ${cap.timeLabel} 截帧插入笔记`);
    }
    return { ...cap, inserted: !!res.ok };
  }

  async function insertQuoteIntoNotes(cue) {
    if (!cue) return false;
    const sec = Math.floor(cue.from);
    const label = formatTime(sec);
    const res = await writeNoteWithVideoSync(
      (boundInfo) => `- ${formatSeekLink(sec, label, boundInfo)} ${cue.text}`,
      { openInEditor: window.App?.getTool?.() !== 'browser' }
    );
    if (res.ok) {
      await persistPlaylistCache();
      setStatus(`已插入 ${label} 字幕摘录`);
    }
    return !!res.ok;
  }

  async function openOrCreateArtifact(relPathOrKind) {
    if (relPathOrKind === 'notes') {
      const abs = await ensureNotesFile({ openInEditor: true });
      return { ok: !!abs, path: toRelPath(abs), absPath: abs };
    }
    if (relPathOrKind === 'outline-doc') {
      return openOutlineDoc();
    }

    const projRoot = projectRoot();
    const noteAbs = resolveTargetNotePath();
    const noteDir = noteAbs ? dirOfPath(noteAbs) : '';
    const scopeDir = cacheScopeInfo.scopeDir || '';
    const baseDir = noteDir || projRoot || scopeDir;
    const vidId = activeVideoId() || 'study';
    const slug = sanitizeCourseSlug(state.title || vidId);

    let abs = '';
    if (relPathOrKind === 'drawio') {
      if (!baseDir) return { ok: false, error: '请先打开项目或笔记' };
      abs = joinPath(baseDir, `${slug}-diagram.drawio`);
    } else if (relPathOrKind === 'demo') {
      if (!baseDir) return { ok: false, error: '请先打开项目或笔记' };
      abs = joinPath(baseDir, `${slug}-demo.html`);
    } else {
      const raw = String(relPathOrKind || '').trim();
      if (!raw) return { ok: false, error: '无效的路径' };
      if (isAbsPath(raw)) {
        const allowed = (projRoot && isPathInsideDir(raw, projRoot))
          || (noteDir && isPathInsideDir(raw, noteDir))
          || (scopeDir && isPathInsideDir(raw, scopeDir));
        if (!allowed) return { ok: false, error: '路径必须位于当前项目、笔记或学习缓存目录内' };
        abs = raw;
      } else {
        const cleanRel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
        if (!cleanRel || cleanRel.split('/').includes('..')) {
          return { ok: false, error: '路径不允许越界' };
        }
        if (!baseDir) return { ok: false, error: '请先打开项目或笔记' };
        abs = joinPath(baseDir, cleanRel);
      }
    }

    const parentDir = dirOfPath(abs);
    if (parentDir && window.myIDE?.fs?.mkdir) {
      await window.myIDE.fs.mkdir(parentDir);
    }
    if (/\.(drawio|html|htm)$/i.test(abs) && window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      let exists = false;
      try {
        const r = await window.myIDE.fs.readFile(abs, 'utf8');
        exists = !!(r && typeof r.content === 'string');
      } catch {}
      if (!exists) {
        const tpl = /\.drawio$/i.test(abs) ? STARTER_DRAWIO : STARTER_DEMO_HTML;
        await writeTextFileWithVersion(abs, tpl);
      }
    }
    if (window.Viewer?.openFile) {
      await window.Viewer.openFile(abs);
      syncUi();
      if (state.mode === 'bilibili' && state.biliDock === 'mini') {
        scheduleDockSync();
      }
      return { ok: true, path: toRelPath(abs), absPath: abs };
    }
    return { ok: false, error: '编辑器视图不可用' };
  }

  function getTranscriptSlice({ from, to, query = '', offset = 0, limit = 40 } = {}) {
    let list = state.cues;
    const f = from != null && Number.isFinite(Number(from)) ? Number(from) : null;
    const t = to != null && Number.isFinite(Number(to)) ? Number(to) : null;
    if (f !== null) list = list.filter((c) => c.to >= f);
    if (t !== null) list = list.filter((c) => c.from <= t);
    const kw = String(query || '').trim().toLowerCase();
    if (kw) list = list.filter((c) => c.text.toLowerCase().includes(kw));
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const count = Math.max(1, Math.min(120, Math.floor(Number(limit) || 40)));
    const items = list.slice(start, start + count).map((c) => ({
      from: c.from,
      to: c.to,
      time: formatTime(c.from),
      text: c.text,
    }));
    return {
      total: list.length,
      offset: start,
      nextOffset: Math.min(list.length, start + items.length),
      hasMore: start + items.length < list.length,
      cues: items,
    };
  }

  function buildContextWindow(centerSec, radius = 45) {
    const start = Math.max(0, centerSec - radius);
    const end = centerSec + radius;
    const slice = getTranscriptSlice({ from: start, to: end, limit: 60 });
    return slice.cues.map((c) => `[${c.time}] ${c.text}`).join('\n');
  }

  async function askAi(kind = 'explain', { cue = null, customPrompt = '' } = {}) {
    if (!window.AiPanel?.askWithStudyContext) {
      MI.toast('AI 面板未就绪', 'err');
      return { ok: false, error: 'AI 面板未就绪' };
    }
    await ensureCacheScope(projectRoot());

    const sec = Math.floor(cue ? cue.from : (state.currentTime || 0));
    const label = formatTime(sec);
    let imageDataUrl = '';
    if (state.withFrame && kind !== 'whisper' && kind !== 'outline') {
      const cap = await captureFrame({ save: false });
      if (cap?.ok && cap.dataUrl) imageDataUrl = cap.dataUrl;
    }

    const windowText = buildContextWindow(sec, 45);
    const projRoot = projectRoot();
    const vidObj = syncActiveIntoPlaylist({ touch: false });
    const vidId = vidObj?.id || activeVideoId() || 'v1';
    const scopeDir = cacheScopeInfo.scopeDir || '';
    const playlistAbsPath = scopeDir ? joinPath(scopeDir, 'playlist.json') : '';
    const transcriptAbsPath = scopeDir ? joinPath(scopeDir, transcriptCacheRel(vidId)) : '';
    const outlineAbsPath = scopeDir ? joinPath(scopeDir, outlineCacheRel(vidId)) : '';

    const notesAbsPath = resolveTargetNotePath();
    const notesPath = notesAbsPath ? toRelPath(notesAbsPath) : '';
    const noteDir = notesAbsPath ? dirOfPath(notesAbsPath) : (projRoot || scopeDir);
    const slug = sanitizeCourseSlug(state.title || vidId);
    const outlineDocAbsPath = resolveOutlineDocPath();
    const diagramAbsPath = noteDir ? joinPath(noteDir, `${slug}-diagram.drawio`) : '';
    const demoAbsPath = noteDir ? joinPath(noteDir, `${slug}-demo.html`) : '';

    const sourceLabel = state.biliUrl || state.sourcePath || '当前视频';
    const isMulti = playlist.videos.length >= 2;
    const seekHint = isMulti
      ? `\`[V1 mm:ss](#study-seek=v1@秒数)\`（请用对应视频编号前缀如 \`v1@\`、\`v2@\` 引用不同视频，当前活动视频请用 \`[${vidId.toUpperCase()} mm:ss](#study-seek=${vidId.toLowerCase()}@秒数)\`）`
      : '`[mm:ss](#study-seek=秒数)`';
    const curSeekAnchor = formatSeekLink(sec, label);
    const fmtTarget = (abs, fallback) => `\`${abs || fallback}\``;

    const promptVars = {
      title: state.title || sourceLabel,
      time: label,
      seek_anchor: curSeekAnchor,
      seek_hint: seekHint,
      frame_hint: imageDataUrl ? '与附带的当前画面截图' : '',
      notes_path: fmtTarget(notesAbsPath, 'notes.md'),
      transcript_path: fmtTarget(transcriptAbsPath, 'transcript-' + vidId + '.json'),
      outline_path: fmtTarget(outlineAbsPath, 'outline-' + vidId + '.json'),
      outline_doc_path: fmtTarget(outlineDocAbsPath, 'outline.md'),
      diagram_path: fmtTarget(diagramAbsPath, 'diagram.drawio'),
      demo_path: fmtTarget(demoAbsPath, 'demo.html'),
      source: state.sourcePath || sourceLabel,
      video_id: vidId,
    };

    const fallbackPrompts = {
      explain: `请结合当前视频「${promptVars.title}」在 ${curSeekAnchor} 附近的字幕${promptVars.frame_hint}，以结构化、图表为主的方式讲解这一段内容（避免大段纯文字堆砌，引用视频位置可用 ${seekHint}）：\n1. **核心结论**：用 1–2 句话点明这一段在讲什么；\n2. **可视化图解**：优先用 Mermaid 图表（按内容自选 \`flowchart TD/LR\`、\`sequenceDiagram\`、\`mindmap\`、\`stateDiagram-v2\` 或 \`timeline\`；含中文括号/冒号等符号的节点标签用双引号包裹防语法报错）直观画出核心逻辑、流程或概念关系；\n3. **结构化拆解**：用 Markdown 表格或精炼分层要点梳理关键概念、步骤、输入输出或对比维度，并标注时间戳 ${seekHint}；\n4. **易错点 / 小结**：按需补充 1–2 条常见误区或记忆抓手。`,
      summary: `请结合当前视频「${promptVars.title}」的内容，整理一份**高度结构化、以图表为主**的 Markdown 学习笔记并写入 ${promptVars.notes_path}（引用视频位置可用 ${seekHint}；如需完整字幕可读取 ${promptVars.transcript_path} 或调用 \`study_transcript\` 工具查看）。笔记结构要求如下（少写大段纯文字，优先用图表与表格表达）：\n1. **核心总览**：2–3 句核心结论 + **1 张全局 Mermaid 图表**（如 \`mindmap\`、\`flowchart TD\` 或 \`timeline\`，含括号/冒号等特殊符号的节点标签用双引号包裹）呈现知识全景；\n2. **结构化速查表**：用 Markdown 表格汇总核心模块/概念/方法、作用与关键对比，并附时间戳 ${seekHint}；\n3. **分模块图解拆解**：按内容主线分节，每节优先用「局部 Mermaid 流程/关系图 + 表格/精炼要点」讲清机制与因果；\n4. **复盘清单**：3–5 条可落地要点或关键 takeaways。`,
      outline: `请基于当前视频「${promptVars.title}」的完整字幕（可调用 \`study_transcript\` 或读取 ${promptVars.transcript_path}），按内容实际节奏划分章节大纲：\n1. 先按严格 JSON 格式 \`{ "title": "${promptVars.title}", "generatedBy": "ai", "sections": [{ "from": 0, "to": 120, "title": "章节标题", "summary": "结构化短要点（核心结论｜关键机制）", "keywords": ["关键词"] }] }\` 写入 ${promptVars.outline_path}（写入后学习工作台会自动刷新大纲）；\n2. 同时生成一份可直接打开阅读的可视化大纲 Markdown 文档写入 ${promptVars.outline_doc_path}，包含：**1 张全局 Mermaid 课程脉络图**（如 \`flowchart LR\` 或 \`mindmap\`，含括号/冒号等符号的节点标签用双引号包裹）+ **Markdown 章节速览表**（时间段 ${seekHint}｜章节｜核心结论｜关键词）；\n3. 写入完成后调用 \`study_open_artifact\` 打开 ${promptVars.outline_doc_path}（或给出可点击文件路径），并在回复中用 Mermaid 脉络图与简明章节表直观展示整节结构，避免大段流水账文字。`,
      drawio: `请围绕当前视频「${promptVars.title}」的内容，生成结构清晰、一眼看懂的标准明文 \`<mxfile>\` draw.io XML 图表并写入 ${promptVars.diagram_path}：\n1. **视觉与布局**：按逻辑分层/分区或泳道组织模块，保持统一主干流向（自上而下或自左向右），节点文字简短精炼（不堆砌长句），合理留白避免连线交叉与遮挡，用柔和配色区分核心模块/输入输出/关键路径；\n2. **交付与说明**：完成后可调用 \`study_open_artifact\` 或给出文件路径以便打开查看，并在回复中附一张简明的 **Markdown 模块对照表**（模块｜核心职责｜上下游关系）辅助快速理解。`,
      html: `请围绕当前视频「${promptVars.title}」在 ${label} 附近讲解的内容，生成一个单文件自包含（内联 CSS/JS，无外部失效依赖）的交互式可视化 HTML 演示并保存为 ${promptVars.demo_path}，完成后在编辑器预览打开：\n1. **图表优先**：以直观的 SVG/Canvas 动态图解、流程高亮或交互式结构图为主体，避免做成大段纯文字文章；\n2. **可操作控件**：提供步骤切换（上一步/下一步/播放）、关键参数滑块或状态切换按钮，边操作边看清原理变化；\n3. **结构化辅助区**：配合紧凑的图例与对比/状态速查卡片，并在回复中用简明表格说明各交互控件对应的知识点。`,
      quiz: `请基于当前视频「${promptVars.title}」在 ${label} 之前已讲的内容，出几道结构化自测思考题考考我（先出题不剧透答案，等我回答后再点评，可附时间戳 ${seekHint}）：\n1. **考点速览表**：先用 Markdown 表格列出题号、考查知识点、题型/难度与对应时间戳；\n2. **分层题目**：覆盖概念辨析、机制推理与场景应用；若涉及流程/架构/状态变化，优先用 1 张简短 Mermaid 图出看图推理或补全题（含特殊符号的节点标签用双引号包裹）；\n3. **作答后点评**：待我回复后，用「正误对照表 + 错因图示/知识补漏」给出反馈。`,
      whisper: `请将本地视频 \`${promptVars.source}\` 转写为带时间戳字幕，按严格 JSON 格式 \`{ "title": "${promptVars.title}", "cues": [{ "from": 0, "to": 5, "text": "..." }] }\` 写入 ${promptVars.transcript_path}（写入后学习工作台会自动加载同步字幕）；完成后用简明 Markdown 表格汇报视频标题、字幕条数、时长与输出文件路径。`,
    };

    const prompt = window.StudyPrompts
      ? window.StudyPrompts.buildPrompt(kind, promptVars, customPrompt)
      : (customPrompt || fallbackPrompts[kind] || fallbackPrompts.explain);
    const autoSend = window.StudyPrompts ? window.StudyPrompts.getAutoSend() : true;
    const contextPayload = {
      projectRoot: projRoot,
      cacheScopeId: cacheScopeInfo.scopeId,
      cacheScopeDir: scopeDir,
      playlistAbsPath,
      activeVideoId: vidId,
      studyMode: state.mode,
      title: state.title,
      source: sourceLabel,
      currentTime: sec,
      currentTimeLabel: label,
      duration: Math.round(state.duration || 0),
      notesPath,
      notesAbsPath,
      outlineDocAbsPath,
      diagramAbsPath,
      demoAbsPath,
      transcriptCachePath: transcriptCacheRel(vidId),
      transcriptAbsPath,
      outlineCachePath: outlineCacheRel(vidId),
      outlineAbsPath,
      playlist: playlist.videos.map((v) => ({
        id: v.id,
        title: v.title,
        mode: v.mode,
        ...(v.mode === 'bilibili' ? { url: v.url } : { path: v.path }),
        duration: Math.round(v.duration || 0),
        lastTime: Math.round(v.lastTime || 0),
        cueCount: v.cueCount || 0,
        outlineCount: v.outlineCount || 0,
        active: v.id === vidId,
      })),
      totalCues: state.cues.length,
      nearbyTranscript: windowText || '（当前尚无字幕，可引导提取 B 站字幕或读取本地字幕文件）',
      outputPreference: '请以高度结构化、图表为主的方式回复（优先 Mermaid 流程图/思维导图/时序图 + Markdown 对比/速查表 + 分层精炼要点），避免大段纯文字堆砌；含中文括号或冒号的 Mermaid 节点标签请用双引号包裹；写入 JSON/XML/HTML 文件时文件正文严格遵循目标格式。',
    };

    const sent = window.AiPanel.askWithStudyContext({
      prompt,
      imageDataUrl,
      attachment: {
        path: `study-context-${vidId}-${label.replace(/:/g, '-')}.json`,
        content: JSON.stringify(contextPayload, null, 2),
      },
      autoSend,
    });
    if (sent) {
      setStatus(autoSend ? `已携带 ${label} 上下文发送给 AI` : '已填入 AI 输入框，可微调后发送');
    }
    return { ok: !!sent };
  }

  function closeQuickNoteModal() {
    if (quickNoteModalBox && quickNoteModalBox.isConnected) {
      const stack = window.Modal?.stack;
      if (Array.isArray(stack) && stack.at(-1) === quickNoteModalBox) {
        window.Modal.hide();
      } else {
        if (Array.isArray(stack)) {
          const stackIdx = stack.indexOf(quickNoteModalBox);
          if (stackIdx >= 0) stack.splice(stackIdx, 1);
          if (!stack.length) document.getElementById('modal-mask')?.classList.add('hidden');
        }
        quickNoteModalBox.remove();
        quickNoteModalBox.onModalHide?.();
      }
      return { ok: true, open: false };
    }
    quickNoteModalBox = null;
    quickNoteInputEl = null;
    quickNoteTsEl = null;
    if (quickToggleBtnEl) {
      quickToggleBtnEl.classList.remove('active');
      quickToggleBtnEl.setAttribute('aria-expanded', 'false');
    }
    return { ok: true, open: false };
  }

  function openQuickNoteModal() {
    if (typeof document === 'undefined' || !window.Modal?.show) {
      return { ok: false, error: '弹窗不可用' };
    }
    if (quickNoteModalBox && quickNoteModalBox.isConnected) {
      if (quickNoteTsEl) quickNoteTsEl.textContent = formatTime(state.currentTime);
      try { quickNoteInputEl?.focus?.(); } catch {}
      return { ok: true, open: true };
    }
    const secLabel = formatTime(state.currentTime);
    const noteTarget = toRelPath(resolveTargetNotePath()) || 'notes.md';
    const box = document.createElement('div');
    box.id = 'study-note-modal';
    box.className = 'm-box study-add-modal study-note-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '时间戳速记');
    box.innerHTML = `
      <div class="study-add-modal-head">
        <div class="study-modal-title-group">
          <span class="study-modal-ic" aria-hidden="true">${SVG.edit}</span>
          <h3>时间戳速记</h3>
          <span class="study-note-ts" id="study-note-ts" title="当前时间戳">${secLabel}</span>
        </div>
        <button type="button" class="study-ic-btn" id="study-note-close" title="关闭 (Esc)" aria-label="关闭">${SVG.clear}</button>
      </div>
      <div class="study-add-modal-body">
        <textarea class="study-note-textarea" id="study-quick-note" rows="3" spellcheck="false" placeholder="记录此刻要点（Enter 写入，Shift+Enter 换行）…" aria-label="时间戳速记"></textarea>
        <div class="study-note-modal-foot">
          <span class="study-note-target"></span>
          <div class="study-note-modal-acts">
            <button type="button" class="study-mini-btn" id="study-note-cancel">取消</button>
            <button type="button" class="study-mini-btn accent" id="study-quick-submit">写入笔记</button>
          </div>
        </div>
      </div>
    `;
    const targetSpan = box.querySelector('.study-note-target');
    if (targetSpan) {
      targetSpan.textContent = `写入 ${noteTarget}`;
      targetSpan.title = noteTarget;
    }
    quickNoteModalBox = box;
    box.onModalHide = () => {
      if (quickNoteModalBox === box) {
        quickNoteModalBox = null;
        quickNoteInputEl = null;
        quickNoteTsEl = null;
      }
      if (quickToggleBtnEl) {
        quickToggleBtnEl.classList.remove('active');
        quickToggleBtnEl.setAttribute('aria-expanded', 'false');
      }
      scheduleDockSync();
    };
    window.Modal.show(box);
    quickNoteTsEl = box.querySelector('#study-note-ts');
    quickNoteInputEl = box.querySelector('#study-quick-note');
    const closeBtn = box.querySelector('#study-note-close');
    const cancelBtn = box.querySelector('#study-note-cancel');
    const submitBtn = box.querySelector('#study-quick-submit');
    if (quickToggleBtnEl) {
      quickToggleBtnEl.classList.add('active');
      quickToggleBtnEl.setAttribute('aria-expanded', 'true');
    }
    let submitting = false;
    const submit = async () => {
      if (submitting) return;
      const val = quickNoteInputEl?.value ?? '';
      submitting = true;
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await addQuickNote(val, { inputEl: quickNoteInputEl });
        if (quickNoteModalBox !== box) return;
        if (res?.ok) closeQuickNoteModal();
        else quickNoteInputEl?.focus?.();
      } finally {
        submitting = false;
        if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
      }
    };
    if (closeBtn) closeBtn.onclick = () => closeQuickNoteModal();
    if (cancelBtn) cancelBtn.onclick = () => closeQuickNoteModal();
    if (submitBtn) submitBtn.onclick = () => { void submit(); };
    if (quickNoteInputEl) {
      quickNoteInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          void submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeQuickNoteModal();
        }
      });
    }
    scheduleDockSync();
    try { quickNoteInputEl?.focus?.(); } catch {}
    return { ok: true, open: true };
  }

  function showCtxMenuAt(anchorBtn, items) {
    const hasReset = typeof window.App?.resetCtxMenu === 'function';
    const menu = hasReset ? window.App.resetCtxMenu('study-ctx-menu') : document.getElementById('ctx-menu');
    if (!menu) return;
    if (!hasReset) {
      menu.className = 'study-ctx-menu';
      menu.replaceChildren();
    }
    menu.setAttribute('role', 'menu');
    for (const it of items) {
      if (it.sep) {
        const s = document.createElement('div');
        s.className = 'ctx-sep';
        menu.appendChild(s);
        continue;
      }
      if (it.header) {
        const h = document.createElement('div');
        h.className = 'study-ctx-header';
        h.textContent = it.header;
        menu.appendChild(h);
        continue;
      }
      const hasCheck = it.checked !== undefined;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ctx-item with-icon'
        + (it.checked ? ' is-checked' : '')
        + (it.danger ? ' danger' : '');
      b.setAttribute('role', hasCheck ? 'menuitemradio' : 'menuitem');
      if (hasCheck) b.setAttribute('aria-checked', String(!!it.checked));
      const iconHtml = hasCheck
        ? `<span class="ctx-item-ic is-check-slot">${it.checked
          ? '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + STUDY_CTX_ICONS.check + '</svg>'
          : ''}</span>`
        : studyCtxIcon(it.icon);
      b.innerHTML = iconHtml + '<span class="ctx-label"></span>';
      b.querySelector('.ctx-label').textContent = it.label;
      if (it.disabled) b.disabled = true;
      b.onclick = (e) => {
        e.stopPropagation();
        menu.classList.add('hidden');
        void it.act?.();
      };
      menu.appendChild(b);
    }
    menu.classList.remove('hidden');
    const r = anchorBtn.getBoundingClientRect();
    const mw = menu.offsetWidth || 200;
    const mh = menu.offsetHeight || 220;
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - mw - 8)) + 'px';
    const topSpace = window.innerHeight - r.bottom - 8;
    const topPos = topSpace >= mh || topSpace >= r.top ? r.bottom + 4 : Math.max(8, r.top - mh - 4);
    menu.style.top = Math.max(8, Math.min(topPos, window.innerHeight - mh - 8)) + 'px';
    scheduleDockSync();
  }

  function openMoreAiMenu(anchorBtn) {
    const items = [
      { icon: 'outline', label: '生成章节大纲', act: () => askAi('outline') },
      { icon: 'note', label: '生成学习笔记', act: () => askAi('summary') },
      { icon: 'diagram', label: '生成架构图', act: () => askAi('drawio') },
      { icon: 'demo', label: '生成交互演示', act: () => askAi('html') },
      { icon: 'quiz', label: '生成自测题', act: () => askAi('quiz') },
    ];
    const customList = window.StudyPrompts?.listCustomPrompts?.() || [];
    if (customList.length) {
      items.push({ sep: true });
      for (const item of customList) {
        items.push({ icon: 'spark', label: item.label, act: () => askAi(item.id) });
      }
    }
    items.push(
      { sep: true },
      {
        icon: 'sliders',
        label: '管理提示词…',
        act: () => window.StudyPrompts?.openPromptManagerModal?.({
          onChanged: () => setStatus('已更新学习台 AI 提示词配置'),
        }),
      }
    );
    showCtxMenuAt(anchorBtn, items);
  }

  function openMorePlayerMenu(anchorBtn) {
    const items = [];
    if (state.mode === 'bilibili') {
      items.push(
        { icon: 'subtitle', label: subFetching ? '提取 B 站字幕中…' : '提取 B 站字幕', disabled: subFetching, act: () => fetchBilibiliSubtitles() },
        { icon: 'mic', label: subTranscribing ? '取消语音转写' : '语音转写字幕', act: () => (subTranscribing ? cancelTranscribe() : transcribeSubtitles()) },
        { icon: 'upload', label: '导入外部字幕…', act: () => importSubtitleFile() },
        { sep: true },
        { icon: 'refresh', label: '刷新画面', act: () => refreshMiniDockView() },
        { icon: 'external', label: isBrowserMainActive() ? '缩回小窗播放' : '打开原网页', act: () => (isBrowserMainActive() ? dockBackToCorner() : openBuiltinBrowser()) }
      );
      if (state.biliLanguages.length > 1) {
        items.push({ sep: true }, { header: '字幕语言' });
        for (const lang of state.biliLanguages) {
          items.push({
            checked: lang.id === state.biliLanguage,
            label: lang.name || lang.id,
            act: () => fetchBilibiliSubtitles(state.biliUrl, lang.id),
          });
        }
      }
    } else {
      items.push(
        { icon: 'upload', label: '导入字幕…', act: () => importSubtitleFile() },
        { icon: 'mic', label: subTranscribing ? '取消语音转写' : '语音转写字幕', disabled: !subTranscribing && !state.sourcePath, act: () => (subTranscribing ? cancelTranscribe() : transcribeSubtitles()) },
        { sep: true },
        { icon: 'pip', label: '画中画', disabled: !state.sourcePath, act: () => togglePip() }
      );
    }
    items.push({ sep: true });

    const curLayout = window.App?.getWorkbenchLayout?.() || document.body.dataset.workbenchLayout || 'default';
    items.push({ header: '三栏布局' });
    for (const item of WORKBENCH_LAYOUT_META) {
      items.push({
        checked: curLayout === item.id,
        label: item.label,
        act: () => {
          window.App?.setWorkbenchLayout?.(item.id);
          scheduleDockSync();
          notify();
        },
      });
    }
    showCtxMenuAt(anchorBtn, items);
  }

  function isTextEditingTarget(target) {
    if (!target) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const t = (target.type || 'text').toLowerCase();
      return t !== 'range' && t !== 'checkbox' && t !== 'button';
    }
    return false;
  }

  function ensureCenterStageDom() {
    if (typeof document === 'undefined') return;
    const contentEl = document.getElementById('content');
    if (!contentEl) return;
    const tabbarEl = document.getElementById('tabbar');

    centerStageEl = document.getElementById('study-center-stage');
    if (!centerStageEl) {
      centerStageEl = document.createElement('section');
      centerStageEl.id = 'study-center-stage';
      centerStageEl.className = 'study-center-stage hidden';
      centerStageEl.setAttribute('aria-label', '中栏视频播放器');
      centerStageEl.tabIndex = -1;
      centerStageEl.innerHTML = `
        <div class="study-center-bar" id="study-center-bar">
          <span class="study-center-title" id="study-center-title">视频播放</span>
          <div class="study-center-acts">
            <div class="study-place-seg" id="study-center-place-seg" role="radiogroup" aria-label="视频画面位置">
              <button type="button" class="study-place-btn" id="study-center-mini-btn" data-place="mini" role="radio" aria-checked="false" title="缩回左侧小窗">小窗</button>
              <button type="button" class="study-place-btn active" id="study-center-center-btn" data-place="center" role="radio" aria-checked="true" title="中栏分屏播放">中栏</button>
              <button type="button" class="study-place-btn" id="study-center-popout-btn" data-place="popout" role="radio" aria-checked="false" title="独立置顶窗口">浮窗</button>
            </div>
            <button type="button" class="study-ic-btn" id="study-center-exit-btn" title="缩回小窗 (Esc)" aria-label="缩回小窗">${SVG.shrink}</button>
          </div>
        </div>
        <div class="study-center-slot" id="study-center-slot" tabindex="-1">
          <button type="button" class="study-bili-poster hidden" id="study-center-poster" aria-label="点击播放 B 站视频">
            <img class="study-bili-poster-img hidden" alt="" referrerpolicy="no-referrer">
            <span class="study-bili-poster-scrim" aria-hidden="true"></span>
            <span class="study-bili-poster-center">
              <span class="study-bili-poster-play" aria-hidden="true">${SVG.play}</span>
              <span class="study-bili-poster-label">点击播放</span>
            </span>
          </button>
        </div>
      `;
      if (tabbarEl && tabbarEl.parentElement === contentEl) {
        contentEl.insertBefore(centerStageEl, tabbarEl);
      } else {
        contentEl.prepend(centerStageEl);
      }
    }

    centerResizerEl = document.getElementById('study-center-resizer');
    if (!centerResizerEl) {
      centerResizerEl = document.createElement('div');
      centerResizerEl.id = 'study-center-resizer';
      centerResizerEl.className = 'study-center-resizer hidden';
      centerResizerEl.title = '拖动调整播放器高度（双击恢复默认）';
      if (tabbarEl && tabbarEl.parentElement === contentEl) {
        contentEl.insertBefore(centerResizerEl, tabbarEl);
      } else {
        centerStageEl.after(centerResizerEl);
      }
    }

    centerTitleEl = centerStageEl.querySelector('#study-center-title');
    centerMiniBtn = centerStageEl.querySelector('#study-center-mini-btn');
    centerPopoutBtn = centerStageEl.querySelector('#study-center-popout-btn');
    centerExitBtn = centerStageEl.querySelector('#study-center-exit-btn');
    centerSlotEl = centerStageEl.querySelector('#study-center-slot');
    centerPosterEl = centerStageEl.querySelector('#study-center-poster');
    if (centerPosterEl && centerPosterEl.dataset.bound !== '1') {
      centerPosterEl.dataset.bound = '1';
      centerPosterEl.onclick = (e) => {
        e.stopPropagation();
        void activateBiliPlayback();
      };
      const pImg = centerPosterEl.querySelector('.study-bili-poster-img');
      if (pImg) {
        pImg.onerror = () => {
          pImg.classList.add('hidden');
          pImg.dataset.src = '';
          pImg.removeAttribute('src');
        };
      }
    }

    if (centerHeightPx > 0) {
      applyCenterHeight(centerHeightPx, { persist: false });
    }

    if (centerStageEl.dataset.studyBound !== '1') {
      centerStageEl.dataset.studyBound = '1';
      if (centerMiniBtn) centerMiniBtn.onclick = () => { void setCenterStageMode(false); };
      centerPopoutBtn.onclick = () => { void setPopoutMode(true); };
      centerExitBtn.onclick = () => { void setCenterStageMode(false); };
      centerSlotEl.addEventListener('dblclick', (e) => {
        if (!e.target?.closest?.('button')) void setCenterStageMode(false);
      });
      centerStageEl.addEventListener('keydown', (e) => {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (isTextEditingTarget(e.target)) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          void setCenterStageMode(false);
          return;
        }
        if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          e.stopPropagation();
          void setCenterStageMode(false);
        } else if (state.mode === 'local' && (e.key === ' ' || e.code === 'Space')) {
          e.preventDefault();
          e.stopPropagation();
          void togglePlayPause();
        } else if (state.mode === 'local' && e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          void seekRelative(-5);
        } else if (state.mode === 'local' && e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          void seekRelative(5);
        } else if (state.mode === 'local' && (e.key === 'm' || e.key === 'M')) {
          e.preventDefault();
          e.stopPropagation();
          toggleMute();
        }
      });

      centerResizerEl.addEventListener('dblclick', () => {
        applyCenterHeight(null, { persist: true });
        syncDockBounds();
      });
      centerResizerEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || !centerStageEl) return;
        e.preventDefault();
        document.body.classList.add('study-center-resizing');
        const overlay = document.createElement('div');
        overlay.className = 'study-center-drag-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;cursor:ns-resize;';
        document.body.appendChild(overlay);

        const applyDragY = (clientY) => {
          const stageRect = centerStageEl.getBoundingClientRect();
          const rawH = clientY - (stageRect?.top || 0);
          applyCenterHeight(rawH, { persist: false });
          syncDockBounds();
        };

        const onMove = (ev) => applyDragY(ev.clientY);
        const finish = () => {
          overlay.remove();
          document.body.classList.remove('study-center-resizing');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', finish);
          window.removeEventListener('blur', finish);
          const curH = parseFloat(centerStageEl.style.height);
          if (Number.isFinite(curH) && curH > 0) {
            applyCenterHeight(curH, { persist: true });
          }
          syncDockBounds();
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', finish);
        window.addEventListener('blur', finish);
      });
    }
  }

  async function handleDroppedFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    const videoPaths = [];
    const subPaths = [];
    for (const file of files) {
      const abs = window.myIDE?.fs?.pathOfDroppedFile?.(file) || file.path || '';
      if (!abs) continue;
      if (/\.(srt|vtt|json|txt)$/i.test(abs)) subPaths.push(abs);
      else if (/\.(mp4|webm|mkv|mov|m4v|avi|flv|ts|ogg)$/i.test(abs)) videoPaths.push(abs);
      else videoPaths.push(abs);
    }
    if (videoPaths.length) {
      await importLocalVideo(videoPaths);
    }
    if (subPaths.length) {
      await importSubtitleFile(subPaths[0]);
    }
  }

  let studyDirExpandBtn = null;
  function wireStudyDirCard() {
    const card = document.getElementById('study-dir-card');
    const trigger = document.getElementById('study-dir-trigger');
    const menu = document.getElementById('study-dir-menu');
    const addBtn = document.getElementById('study-dir-add');
    const colBtn = document.getElementById('study-dir-collapse');
    if (!card || !trigger || !menu) return;
    const closeMenu = () => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    };
    trigger.onclick = (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      if (willOpen) refreshDirCard();
      menu.hidden = !willOpen;
      trigger.setAttribute('aria-expanded', String(willOpen));
    };
    if (addBtn) addBtn.onclick = () => { closeMenu(); void window.App?.openStudyFolder?.(); };
    if (colBtn) colBtn.onclick = () => { closeMenu(); window.App?.toggleSidebar?.(true); };
    document.addEventListener('pointerdown', (e) => {
      if (!menu.hidden && !card.contains(e.target)) closeMenu();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) closeMenu();
    }, true);
    window.addEventListener('blur', () => {
      if (!menu.hidden) closeMenu();
    });
    const contentEl = document.getElementById('content');
    if (contentEl && !studyDirExpandBtn) {
      studyDirExpandBtn = document.createElement('button');
      studyDirExpandBtn.type = 'button';
      studyDirExpandBtn.className = 'rs-floating-expand study-rail-expand';
      studyDirExpandBtn.title = '展开学习侧栏';
      studyDirExpandBtn.setAttribute('aria-label', '展开学习侧栏');
      studyDirExpandBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg>';
      studyDirExpandBtn.onclick = () => window.App?.toggleSidebar?.(false);
      contentEl.appendChild(studyDirExpandBtn);
    }
    refreshDirCard();
  }

  function refreshDirCard() {
    const labelEl = document.getElementById('study-dir-label');
    const menu = document.getElementById('study-dir-menu');
    const trigger = document.getElementById('study-dir-trigger');
    if (!labelEl || !menu) return;
    const active = getStudyRoot();
    const activeKey = normPath(active);
    const list = (window.App?.getStudyProjects?.() || []).map((x) => (typeof x === 'string' ? x : x?.path)).filter(Boolean);
    if (active && !list.some((p) => normPath(p) === activeKey)) list.unshift(active);

    const activeName = active ? (active.split(/[\\/]/).filter(Boolean).pop() || active) : '未选学习目录';
    labelEl.textContent = activeName;
    labelEl.title = active || '未选学习目录（可直接播放视频与 AI 伴学）';

    menu.replaceChildren();
    const closeMenu = () => {
      menu.hidden = true;
      trigger?.setAttribute('aria-expanded', 'false');
    };
    const mkItem = (name, title, isCur, onClick, extraCls = '') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rs-lib-menu-item' + (isCur ? ' active' : '') + (extraCls ? ' ' + extraCls : '');
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(!!isCur));
      if (title) btn.title = title;
      const nm = document.createElement('span');
      nm.className = 'rs-lib-menu-name';
      nm.textContent = name;
      const chk = document.createElement('span');
      chk.className = 'rs-lib-menu-chk';
      chk.textContent = isCur ? '✓' : '';
      btn.append(nm, chk);
      btn.onclick = () => { closeMenu(); onClick(); };
      return btn;
    };
    menu.appendChild(mkItem('未选学习目录', '不绑定本地文件夹，直接看视频与 AI 伴学', !active, () => {
      void window.App?.clearStudyProject?.();
    }));
    for (const p of list) {
      const name = p.split(/[\\/]/).filter(Boolean).pop() || p;
      menu.appendChild(mkItem(name, p, !!active && normPath(p) === activeKey, () => {
        void window.App?.openStudyProject?.(p);
      }));
    }
    const sep = document.createElement('div');
    sep.className = 'rs-lib-menu-sep';
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'rs-lib-menu-item rs-lib-menu-add';
    openBtn.textContent = '+ 打开本地学习目录…';
    openBtn.onclick = () => { closeMenu(); void window.App?.openStudyFolder?.(); };
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'rs-lib-menu-item rs-lib-menu-add';
    newBtn.textContent = '+ 新建学习目录…';
    newBtn.onclick = () => { closeMenu(); void window.App?.createStudyProject?.(); };
    menu.append(sep, openBtn, newBtn);
  }

  function renderPanelDom() {
    rootEl = document.getElementById('panel-study');
    if (!rootEl || rootEl.dataset.studyMounted === '1') return;
    rootEl.dataset.studyMounted = '1';
    rootEl.tabIndex = -1;
    rootEl.innerHTML = `
      <div class="rs-lib-card study-dir-card" id="study-dir-card">
        <span class="rs-lib-icon" aria-hidden="true">${SVG.video}</span>
        <button type="button" class="rs-lib-trigger" id="study-dir-trigger" data-study-dir-trigger aria-haspopup="menu" aria-expanded="false">
          <span class="rs-lib-label" id="study-dir-label">未选学习目录</span>
          <svg class="ic rs-lib-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>
        </button>
        <button type="button" class="rs-icon-btn" id="study-dir-add" title="打开本地学习目录" aria-label="打开学习目录">${SVG.plus}</button>
        <button type="button" class="rs-icon-btn" id="study-dir-collapse" title="收起左侧学习栏" aria-label="收起左侧学习栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>
        <div class="rs-lib-menu" id="study-dir-menu" data-study-dir-menu role="menu" aria-label="切换学习目录" hidden></div>
      </div>
      <div class="study-stage">
        <div class="study-popout-bar hidden" id="study-popout-bar">
          <span class="study-popout-label">${SVG.popout}<span>浮窗播放中</span></span>
          <div class="study-place-seg" role="group" aria-label="切换视频位置">
            <button type="button" class="study-place-btn" id="study-popout-to-mini" title="回到左侧小窗">小窗</button>
            <button type="button" class="study-place-btn" id="study-popout-to-center" title="移至中栏分屏">中栏</button>
          </div>
        </div>
        <div class="study-media-card" id="study-media-card">
          <div class="study-video-empty" id="study-video-empty">
            <div class="study-empty-prompt">
              <span class="study-empty-badge" aria-hidden="true">${SVG.video}</span>
              <span>拖入视频 / 字幕开始学习</span>
            </div>
            <div class="study-empty-input-row">
              <input type="text" class="study-url-input" id="study-empty-input" spellcheck="false" autocomplete="off" placeholder="粘贴 B 站链接、BV 号或输关键词找视频…" aria-label="粘贴 B 站链接、BV 号或搜索关键词">
              <button type="button" class="study-empty-go" id="study-empty-go" title="打开链接或搜索 (Enter)" aria-label="打开链接或搜索">${SVG.enter}</button>
            </div>
            <div class="study-empty-acts">
              <button type="button" class="study-mini-btn" id="study-empty-import">${SVG.folder}<span>本地视频</span></button>
              <button type="button" class="study-mini-btn" id="study-empty-browse" title="打开浏览器空间去 B 站找视频">${SVG.search}<span>去 B 站找</span></button>
              <button type="button" class="study-mini-btn" id="study-empty-bili-sync">${SVG.sync}<span>同步 B 站</span></button>
            </div>
          </div>

          <div class="study-video-wrap hidden" id="study-video-wrap">
            <video id="study-video" playsinline></video>
            <span class="study-local-status hidden" id="study-local-status">本地</span>
            <div class="study-video-corner" id="study-video-corner">
              <div class="study-place-seg" id="study-local-place-seg" role="radiogroup" aria-label="视频画面位置">
                <button type="button" class="study-place-btn active" id="study-local-mini-btn" data-place="mini" role="radio" aria-checked="true" title="小窗播放">小窗</button>
                <button type="button" class="study-place-btn" id="study-local-center-btn" data-place="center" role="radio" aria-checked="false" title="中栏分屏放大 (F)">中栏</button>
                <button type="button" class="study-place-btn" id="study-local-popout-btn" data-place="popout" role="radio" aria-checked="false" title="独立置顶窗口">浮窗</button>
              </div>
              <button type="button" class="study-ic-btn study-collapse-btn" id="study-local-dock-toggle" title="收起画面" aria-label="收起画面" aria-expanded="true">${SVG.chevronUp}</button>
            </div>
          </div>

          <div class="study-bili-card hidden" id="study-bili-card">
            <div class="study-bili-stage">
              <div class="study-bili-corner-bar">
                <span class="study-conn-dot" id="study-bili-dot" data-state="idle" aria-hidden="true"></span>
                <span class="study-bili-source-tag" id="study-bili-source-tag">B站</span>
                <div class="study-bili-corner-acts">
                  <div class="study-place-seg" id="study-bili-place-seg" role="radiogroup" aria-label="视频画面位置">
                    <button type="button" class="study-place-btn active" id="study-bili-mini-btn" data-place="mini" role="radio" aria-checked="true" title="小窗播放">小窗</button>
                    <button type="button" class="study-place-btn" id="study-bili-center-btn" data-place="center" role="radio" aria-checked="false" title="中栏分屏放大 (F)">中栏</button>
                    <button type="button" class="study-place-btn" id="study-bili-popout-btn" data-place="popout" role="radio" aria-checked="false" title="独立置顶窗口">浮窗</button>
                  </div>
                  <button type="button" class="study-ic-btn study-collapse-btn" id="study-bili-dock-toggle" title="收起画面" aria-label="收起画面" aria-expanded="true">${SVG.chevronUp}</button>
                </div>
              </div>
              <div class="study-bili-mini-slot hidden" id="study-bili-mini-slot">
                <button type="button" class="study-bili-poster hidden" id="study-bili-mini-poster" aria-label="点击播放 B 站视频">
                  <img class="study-bili-poster-img hidden" alt="" referrerpolicy="no-referrer">
                  <span class="study-bili-poster-scrim" aria-hidden="true"></span>
                  <span class="study-bili-poster-center">
                    <span class="study-bili-poster-play" aria-hidden="true">${SVG.play}</span>
                    <span class="study-bili-poster-label">点击播放</span>
                  </span>
                </button>
                <div class="study-bili-mini-hint hidden" id="study-bili-mini-hint">
                  ${SVG.pipDock}
                  <span>B 站视频可停靠在此小窗，双击或按 F 中栏放大</span>
                </div>
              </div>
            </div>
          </div>

          <div class="study-player-bar" id="study-player-bar">
            <input type="range" class="study-timeline" id="study-timeline" min="0" max="100" step="1" value="0" aria-label="视频进度">
            <div class="study-ctrl-row">
              <div class="study-ctrl-left">
                <button type="button" class="study-ic-btn" id="study-back-5" title="快退 5 秒 (←)" aria-label="快退 5 秒">${SVG.back5}</button>
                <button type="button" class="study-ic-btn" id="study-play" title="播放 (Space)" aria-label="播放">${SVG.play}</button>
                <button type="button" class="study-ic-btn" id="study-fwd-5" title="快进 5 秒 (→)" aria-label="快进 5 秒">${SVG.fwd5}</button>
                <span class="study-time" id="study-time">00:00 / 00:00</span>
              </div>
              <div class="study-ctrl-right">
                <div class="study-vol-wrap" id="study-vol-wrap">
                  <button type="button" class="study-ic-btn" id="study-mute" title="静音 (M)" aria-label="静音">${SVG.volOn}</button>
                  <input type="range" class="study-vol-slider" id="study-volume" min="0" max="100" step="1" value="100" aria-label="音量" title="音量 100%">
                </div>
                <button type="button" class="study-speed-btn" id="study-speed" title="切换倍速">1.0x</button>
                <button type="button" class="study-ic-btn" id="study-snap" title="截帧插入当前笔记" aria-label="截帧" hidden>${SVG.camera}</button>
              </div>
            </div>
          </div>
        </div>

        <div class="study-action-strip">
          <div class="study-ai-group">
            <button type="button" class="study-mini-btn accent" id="study-ask-seg" title="携带当前前后 45s 字幕与画面发给右侧 AI">${SVG.spark}<span>问这一段</span></button>
            <button type="button" class="study-mini-btn" id="study-ai-more" title="章节大纲 / 总结 / 图表 / 演示 / 费曼出题">AI 产出 ▾</button>
          </div>
          <div class="study-assets-group">
            <button type="button" class="study-ic-btn study-frame-toggle active" id="study-with-frame" aria-pressed="true" aria-label="提问附带当前画面" title="提问附带当前画面（已开启，点击关闭）">${SVG.camera}</button>
            <button type="button" class="study-ic-btn" id="study-quick-toggle" aria-expanded="false" title="记一条时间戳笔记" aria-label="时间戳速记">${SVG.edit}</button>
            <button type="button" class="study-ic-btn" id="study-more-btn" title="更多操作" aria-label="更多操作" aria-expanded="false">${SVG.more}</button>
          </div>
        </div>
      </div>

      <div class="study-sub-section" id="study-sub-section">
        <div class="study-sub-head">
          <div class="study-seg" role="tablist" aria-label="文件、视频清单、章节大纲与字幕">
            <button type="button" class="study-sub-tab" data-sub-view="files" role="tab" aria-selected="false">文件<span class="study-sub-tab-cnt" id="study-sub-files-count" data-zero="1">0</span></button>
            <button type="button" class="study-sub-tab active" data-sub-view="videos" role="tab" aria-selected="true">视频<span class="study-sub-tab-cnt" id="study-sub-videos-count" data-zero="1">0</span></button>
            <button type="button" class="study-sub-tab" data-sub-view="outline" role="tab" aria-selected="false">大纲<span class="study-sub-tab-cnt" id="study-sub-outline-count" data-zero="1">0</span></button>
            <button type="button" class="study-sub-tab" data-sub-view="cues" role="tab" aria-selected="false">字幕<span class="study-sub-tab-cnt" id="study-sub-cues-count" data-zero="1">0</span></button>
          </div>
          <div class="study-sub-head-acts">
            <button type="button" class="study-ic-btn" id="study-playlist-new-folder-btn" title="新建视频文件夹" aria-label="新建视频文件夹">${SVG.folderPlus}</button>
            <button type="button" class="study-ic-btn" id="study-playlist-add-btn" title="添加视频到专题清单" aria-label="添加视频" aria-expanded="false">${SVG.plus}</button>
            <button type="button" class="study-ic-btn hidden" id="study-outline-refresh" title="刷新大纲（重新读取缓存）" aria-label="刷新大纲">${SVG.sync}</button>
          </div>
        </div>

        <div class="study-file-bar hidden" id="study-file-bar">
          <span class="study-file-root-path sr-only" id="study-file-root-path"></span>
          <input type="search" class="study-file-filter" id="study-file-filter" data-study-file-filter="1" placeholder="筛选文件…" aria-label="筛选学习文件">
          <div class="study-file-bar-acts">
            <button type="button" class="study-mini-btn study-file-act-btn" id="study-file-new-note" title="新建文件">${SVG.plus}<span>文件</span></button>
            <button type="button" class="study-mini-btn study-file-act-btn" id="study-file-new-dir" title="新建子目录">${SVG.folder}<span>目录</span></button>
            <button type="button" class="study-ic-btn" id="study-file-sort" data-study-file-sort="1" title="切换排序（名称 / 修改时间）" aria-label="切换排序">${SVG.sort}</button>
            <button type="button" class="study-ic-btn" id="study-file-refresh" title="刷新目录" aria-label="刷新目录">${SVG.sync}</button>
            <button type="button" class="study-ic-btn" id="study-file-reveal" title="在资源管理器中打开目录" aria-label="在资源管理器中打开目录">${SVG.external}</button>
          </div>
        </div>

        <div class="study-sub-search-row hidden" id="study-sub-search-row">
          <span class="study-sub-search-wrap">
            ${SVG.search}
            <input type="text" class="study-sub-search" id="study-sub-search" placeholder="搜索字幕…" aria-label="搜索字幕或大纲" spellcheck="false" autocomplete="off">
            <button type="button" class="study-sub-clear hidden" id="study-sub-clear" title="清空搜索 (Esc)" aria-label="清空搜索">${SVG.clear}</button>
          </span>
        </div>

        <div class="study-lang-bar hidden" id="study-lang-bar">
          <span class="study-lang-lbl">字幕语言</span>
          <select class="study-select" id="study-bili-lang" aria-label="切换字幕语言" title="切换 B 站字幕语言"></select>
        </div>

        <div class="study-sub-list" id="study-sub-list"></div>

        <div class="study-doc-outline-resizer hidden" id="study-doc-outline-resizer" title="拖动调整文档大纲高度（双击恢复默认）"></div>
        <section class="study-doc-outline hidden" id="study-doc-outline" aria-label="文档大纲">
          <div class="study-doc-outline-head" id="study-doc-outline-head" role="button" tabindex="0" aria-expanded="true">
            <span class="study-doc-outline-chev" id="study-doc-outline-chev" aria-hidden="true">${SVG.chevronDown}</span>
            <span class="study-doc-outline-title">文档大纲</span>
            <span class="study-doc-outline-file hidden" id="study-doc-outline-file"></span>
            <span class="study-doc-outline-count" id="study-doc-outline-count" data-zero="1">0</span>
            <div class="study-doc-outline-acts">
              <button type="button" class="study-ic-btn hidden" id="study-doc-outline-filter-btn" title="过滤标题" aria-label="过滤标题" aria-pressed="false">${SVG.search}</button>
              <button type="button" class="study-ic-btn hidden" id="study-doc-outline-toggle-all" title="折叠全部章节" aria-label="折叠全部章节">${SVG.chevronUp}</button>
            </div>
          </div>
          <div class="study-doc-outline-filter-row hidden" id="study-doc-outline-filter-row">
            <span class="study-doc-outline-filter-wrap">
              ${SVG.search}
              <input type="text" class="study-doc-outline-filter" id="study-doc-outline-filter" placeholder="过滤文档标题…" aria-label="过滤文档标题" spellcheck="false" autocomplete="off">
              <button type="button" class="study-sub-clear hidden" id="study-doc-outline-filter-clear" title="清空过滤 (Esc)" aria-label="清空过滤">${SVG.clear}</button>
            </span>
          </div>
          <div class="study-doc-outline-list" id="study-doc-outline-list" role="tree" aria-label="文档大纲列表"></div>
        </section>

        <button type="button" class="study-follow-pill hidden" id="study-follow-back" title="滚动回当前播放字幕句并恢复自动跟随">
          ${SVG.follow}<span>回到当前句</span>
        </button>
      </div>

      <div class="study-status-bar">
        <span id="study-status">就绪</span>
        <button type="button" class="study-status-undo hidden" id="study-status-undo">撤销</button>
      </div>
    `;

    ensureCenterStageDom();
    wireStudyDirCard();

    studyStageEl = rootEl.querySelector('.study-stage');
    popoutBarEl = rootEl.querySelector('#study-popout-bar');
    actionStripEl = rootEl.querySelector('.study-action-strip');
    const popToMini = rootEl.querySelector('#study-popout-to-mini');
    const popToCenter = rootEl.querySelector('#study-popout-to-center');
    if (popToMini) popToMini.onclick = () => { void setPopoutMode(false, { reason: 'dock' }); };
    if (popToCenter) popToCenter.onclick = () => { void setCenterStageMode(true); };
    videoEl = rootEl.querySelector('#study-video');
    mediaCardEl = rootEl.querySelector('#study-media-card');
    emptyVideoEl = rootEl.querySelector('#study-video-empty');
    emptyInputEl = rootEl.querySelector('#study-empty-input');
    const emptyGoEl = rootEl.querySelector('#study-empty-go');
    if (emptyGoEl && emptyInputEl) {
      emptyGoEl.onclick = () => {
        const val = emptyInputEl.value.trim();
        if (!val) { emptyInputEl.focus(); return; }
        void openVideoInput(val);
      };
    }
    emptyImportBtn = rootEl.querySelector('#study-empty-import');
    emptyBiliSyncBtn = rootEl.querySelector('#study-empty-bili-sync');
    videoWrapEl = rootEl.querySelector('#study-video-wrap');
    videoCornerEl = rootEl.querySelector('#study-video-corner');
    localStatusEl = rootEl.querySelector('#study-local-status');
    localMiniBtn = rootEl.querySelector('#study-local-mini-btn');
    localCenterBtn = rootEl.querySelector('#study-local-center-btn');
    localPopoutBtn = rootEl.querySelector('#study-local-popout-btn');
    localDockToggleBtn = rootEl.querySelector('#study-local-dock-toggle');
    biliCardEl = rootEl.querySelector('#study-bili-card');
    biliMiniSlotEl = rootEl.querySelector('#study-bili-mini-slot');
    biliMiniPosterEl = rootEl.querySelector('#study-bili-mini-poster');
    if (biliMiniPosterEl) {
      biliMiniPosterEl.onclick = (e) => {
        e.stopPropagation();
        void activateBiliPlayback();
      };
      const mpImg = biliMiniPosterEl.querySelector('.study-bili-poster-img');
      if (mpImg) {
        mpImg.onerror = () => {
          mpImg.classList.add('hidden');
          mpImg.dataset.src = '';
          mpImg.removeAttribute('src');
        };
      }
    }
    biliMiniHintEl = rootEl.querySelector('#study-bili-mini-hint');
    biliConnDotEl = rootEl.querySelector('#study-bili-dot');
    biliSourceTagEl = rootEl.querySelector('#study-bili-source-tag');
    biliDockToggleBtn = rootEl.querySelector('#study-bili-dock-toggle');
    biliMiniBtn = rootEl.querySelector('#study-bili-mini-btn');
    biliCenterBtn = rootEl.querySelector('#study-bili-center-btn');
    biliPopoutBtn = rootEl.querySelector('#study-bili-popout-btn');
    playerBarEl = rootEl.querySelector('#study-player-bar');
    timelineEl = rootEl.querySelector('#study-timeline');
    timeEl = rootEl.querySelector('#study-time');
    playBtn = rootEl.querySelector('#study-play');
    speedBtn = rootEl.querySelector('#study-speed');
    muteBtn = rootEl.querySelector('#study-mute');
    volWrapEl = rootEl.querySelector('#study-vol-wrap');
    volumeEl = rootEl.querySelector('#study-volume');
    moreBtn = rootEl.querySelector('#study-more-btn');
    quickToggleBtnEl = rootEl.querySelector('#study-quick-toggle');
    if (quickToggleBtnEl) {
      quickToggleBtnEl.onclick = () => {
        openQuickNoteModal();
      };
    }
    withFrameBtn = rootEl.querySelector('#study-with-frame');
    subSectionEl = rootEl.querySelector('#study-sub-section');
    subVideosCountEl = rootEl.querySelector('#study-sub-videos-count');
    subCuesCountEl = rootEl.querySelector('#study-sub-cues-count');
    subOutlineCountEl = rootEl.querySelector('#study-sub-outline-count');
    subFilesCountEl = rootEl.querySelector('#study-sub-files-count');
    playlistAddBtn = rootEl.querySelector('#study-playlist-add-btn');
    playlistNewFolderBtn = rootEl.querySelector('#study-playlist-new-folder-btn');
    playlistAddBarEl = null;
    addInputEl = null;
    addGoBtn = null;
    addLocalBtn = null;
    addBiliSyncBtn = null;
    subSearchRowEl = rootEl.querySelector('#study-sub-search-row');
    subSearchEl = rootEl.querySelector('#study-sub-search');
    subClearEl = rootEl.querySelector('#study-sub-clear');
    outlineRefreshBtn = rootEl.querySelector('#study-outline-refresh');
    fileBarEl = rootEl.querySelector('#study-file-bar');
    fileRootPathEl = rootEl.querySelector('#study-file-root-path');
    fileFilterEl = rootEl.querySelector('#study-file-filter');
    fileSortBtn = rootEl.querySelector('#study-file-sort');
    fileNewNoteBtn = rootEl.querySelector('#study-file-new-note');
    fileNewDirBtn = rootEl.querySelector('#study-file-new-dir');
    fileRefreshBtn = rootEl.querySelector('#study-file-refresh');
    fileRevealBtn = rootEl.querySelector('#study-file-reveal');
    docOutlineResizerEl = rootEl.querySelector('#study-doc-outline-resizer');
    docOutlineEl = rootEl.querySelector('#study-doc-outline');
    docOutlineHeadEl = rootEl.querySelector('#study-doc-outline-head');
    docOutlineChevEl = rootEl.querySelector('#study-doc-outline-chev');
    docOutlineFileEl = rootEl.querySelector('#study-doc-outline-file');
    docOutlineCountEl = rootEl.querySelector('#study-doc-outline-count');
    docOutlineFilterBtn = rootEl.querySelector('#study-doc-outline-filter-btn');
    docOutlineToggleAllBtn = rootEl.querySelector('#study-doc-outline-toggle-all');
    docOutlineFilterRowEl = rootEl.querySelector('#study-doc-outline-filter-row');
    docOutlineFilterEl = rootEl.querySelector('#study-doc-outline-filter');
    docOutlineFilterClearEl = rootEl.querySelector('#study-doc-outline-filter-clear');
    docOutlineListEl = rootEl.querySelector('#study-doc-outline-list');
    langBarEl = rootEl.querySelector('#study-lang-bar');
    biliLangSelectEl = rootEl.querySelector('#study-bili-lang');
    subListEl = rootEl.querySelector('#study-sub-list');
    followPillEl = rootEl.querySelector('#study-follow-back');
    statusBarEl = rootEl.querySelector('.study-status-bar');
    statusEl = rootEl.querySelector('#study-status');
    undoBtnEl = rootEl.querySelector('#study-status-undo');

    // 第 1 段空态入口
    emptyImportBtn.onclick = () => { void importLocalVideo(); };
    emptyBiliSyncBtn.onclick = () => { void syncFromBilibili(); };
    const emptyBrowseBtn = rootEl.querySelector('#study-empty-browse');
    if (emptyBrowseBtn) emptyBrowseBtn.onclick = () => { void browseBilibiliToPick(emptyInputEl?.value || ''); };
    emptyInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        void openVideoInput(emptyInputEl.value);
      }
    });

    // 画面右上角位置切换与折叠控制
    const bindPlacementRadiogroup = (groupEl) => {
      if (!groupEl) return;
      groupEl.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const btns = [...groupEl.querySelectorAll('.study-place-btn')];
        const idx = btns.indexOf(document.activeElement);
        if (idx < 0 || !btns.length) return;
        e.preventDefault();
        const next = btns[(idx + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
        next.focus();
        next.click();
      });
    };
    bindPlacementRadiogroup(rootEl.querySelector('#study-bili-place-seg'));
    bindPlacementRadiogroup(rootEl.querySelector('#study-local-place-seg'));

    biliMiniBtn.onclick = async () => {
      if (popoutMode) await setPopoutMode(false, { reason: 'dock' });
      if (centerStageMode) await setCenterStageMode(false);
      setBiliDock('mini');
    };
    biliCenterBtn.onclick = () => { void setCenterStageMode(true); };
    biliPopoutBtn.onclick = () => { void setPopoutMode(true); };
    biliDockToggleBtn.onclick = () => {
      const isCollapsed = !popoutMode && !centerStageMode && state.biliDock === 'hidden';
      if (isCollapsed) { setBiliDock('mini'); return; }
      if (popoutMode) {
        void setPopoutMode(false, { reason: 'dock', skipDockRestore: true }).then(() => setBiliDock('hidden'));
        return;
      }
      setBiliDock('hidden');
    };

    localMiniBtn.onclick = async () => {
      if (popoutMode) await setPopoutMode(false, { reason: 'dock' });
      if (centerStageMode) await setCenterStageMode(false);
      setLocalCollapsed(false);
    };
    localCenterBtn.onclick = () => { void setCenterStageMode(true); };
    localPopoutBtn.onclick = () => { void setPopoutMode(true); };
    localDockToggleBtn.onclick = () => {
      const isCollapsed = !popoutMode && !centerStageMode && localCollapsed;
      if (isCollapsed) { setLocalCollapsed(false); return; }
      if (popoutMode) {
        void setPopoutMode(false, { reason: 'dock', skipDockRestore: true }).then(() => setLocalCollapsed(true));
        return;
      }
      setLocalCollapsed(true);
    };

    videoWrapEl.addEventListener('dblclick', (e) => {
      if (!e.target?.closest?.('button') && state.sourcePath) void toggleCenterStageMode();
    });
    biliMiniSlotEl.addEventListener('dblclick', (e) => {
      if (!e.target?.closest?.('button')) void toggleCenterStageMode();
    });

    // 播控栏
    rootEl.querySelector('#study-back-5').onclick = () => { void seekRelative(-5); };
    rootEl.querySelector('#study-fwd-5').onclick = () => { void seekRelative(5); };
    playBtn.onclick = () => { void togglePlayPause(); };
    speedBtn.onclick = () => {
      const idx = (SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length;
      void setPlaybackRate(SPEEDS[idx]);
    };
    muteBtn.onclick = () => { toggleMute(); };
    if (volumeEl) {
      volumeEl.addEventListener('input', () => {
        setVolume((Number(volumeEl.value) || 0) / 100, { immediate: false });
      });
      volumeEl.addEventListener('change', () => {
        setVolume((Number(volumeEl.value) || 0) / 100, { immediate: true });
      });
    }
    if (volWrapEl) {
      volWrapEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        const base = (state.muted || state.volume <= 0) ? 0 : state.volume;
        const step = e.deltaY < 0 ? 0.05 : -0.05;
        setVolume(Math.max(0, Math.min(1, Math.round((base + step) * 20) / 20)), { immediate: false });
      }, { passive: false });
    }
    rootEl.querySelector('#study-snap').onclick = () => { void insertFrameIntoNotes(); };
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      openMorePlayerMenu(e.currentTarget);
    };
    timelineEl.addEventListener('input', () => {
      void seek(Number(timelineEl.value) || 0);
    });

    // 第 2 段 AI 操作
    rootEl.querySelector('#study-ask-seg').onclick = () => { void askAi('explain'); };
    rootEl.querySelector('#study-ai-more').onclick = (e) => {
      e.stopPropagation();
      openMoreAiMenu(e.currentTarget);
    };
    withFrameBtn.onclick = () => {
      state.withFrame = !state.withFrame;
      syncUi();
      saveLocalMeta();
      void persistPlaylistCache();
      notify();
    };

    // 第 3 段 Tabs 与工具
    rootEl.querySelectorAll('.study-sub-tab').forEach((btn) => {
      btn.onclick = () => setSubView(btn.dataset.subView);
    });
    playlistAddBtn.onclick = () => { openAddVideoModal(); };
    if (playlistNewFolderBtn) playlistNewFolderBtn.onclick = () => { void createVideoFolder(); };

    outlineRefreshBtn.onclick = () => { void refreshOutlineNow({ silent: false }); };
    fileNewNoteBtn.onclick = () => { void createStudyFile(); };
    fileNewDirBtn.onclick = () => { void createStudyDir(); };
    if (fileFilterEl) {
      fileFilterEl.value = fileTreeFilterQuery || '';
      fileFilterEl.oninput = () => {
        fileTreeFilterQuery = fileFilterEl.value || '';
        renderFileTree();
      };
      fileFilterEl.onkeydown = (e) => {
        if (e.key === 'Escape' && fileFilterEl.value) {
          e.stopPropagation();
          fileFilterEl.value = '';
          fileTreeFilterQuery = '';
          renderFileTree();
        }
      };
    }
    if (fileSortBtn) {
      fileSortBtn.onclick = () => {
        fileTreeSortBy = fileTreeSortBy === 'mtime' ? 'name' : 'mtime';
        fileSortBtn.classList.toggle('active', fileTreeSortBy === 'mtime');
        fileSortBtn.title = fileTreeSortBy === 'mtime' ? '按修改时间排序（点击切回名称排序）' : '按名称排序（点击按修改时间排序）';
        renderFileTree();
      };
    }
    fileRefreshBtn.onclick = () => { void refreshStudyFileTree({ silent: false, invalidateAll: true }); };
    fileRevealBtn.onclick = () => {
      const studyRoot = getStudyRoot();
      if (studyRoot) window.myIDE?.shell?.showInFolder?.(studyRoot);
    };

    if (docOutlineHeadEl) {
      docOutlineHeadEl.onclick = (e) => {
        if (e.target?.closest?.('.study-doc-outline-acts')) return;
        setDocOutlineCollapsed(!docOutlinePanelCollapsed);
      };
      docOutlineHeadEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setDocOutlineCollapsed(!docOutlinePanelCollapsed);
        }
      });
    }
    if (docOutlineFilterBtn) {
      docOutlineFilterBtn.onclick = (e) => {
        e.stopPropagation();
        if (docOutlinePanelCollapsed) setDocOutlineCollapsed(false);
        docOutlineState.filterOpen = !docOutlineState.filterOpen;
        if (!docOutlineState.filterOpen && docOutlineState.filter) {
          docOutlineState.filter = '';
          if (docOutlineFilterEl) docOutlineFilterEl.value = '';
        }
        renderDocOutline();
        if (docOutlineState.filterOpen) docOutlineFilterEl?.focus();
      };
    }
    if (docOutlineToggleAllBtn) {
      docOutlineToggleAllBtn.onclick = (e) => {
        e.stopPropagation();
        if (docOutlinePanelCollapsed) setDocOutlineCollapsed(false);
        toggleDocOutlineAll();
      };
    }
    if (docOutlineFilterEl) {
      docOutlineFilterEl.addEventListener('input', (e) => {
        if (e.isComposing) return;
        docOutlineState.filter = docOutlineFilterEl.value;
        renderDocOutline();
      });
      docOutlineFilterEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (docOutlineState.filter) {
            docOutlineState.filter = '';
            docOutlineFilterEl.value = '';
          } else {
            docOutlineState.filterOpen = false;
          }
          renderDocOutline();
        }
      });
    }
    if (docOutlineFilterClearEl) {
      docOutlineFilterClearEl.onclick = () => {
        docOutlineState.filter = '';
        if (docOutlineFilterEl) docOutlineFilterEl.value = '';
        renderDocOutline();
        docOutlineFilterEl?.focus();
      };
    }
    if (docOutlineResizerEl) {
      docOutlineResizerEl.addEventListener('dblclick', () => {
        applyDocOutlineHeight(null, { persist: true });
      });
      docOutlineResizerEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || !subSectionEl || docOutlinePanelCollapsed) return;
        e.preventDefault();
        document.body.classList.add('study-doc-outline-resizing');
        const overlay = document.createElement('div');
        overlay.className = 'resize-drag-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;cursor:ns-resize;';
        document.body.appendChild(overlay);
        const onMove = (ev) => {
          const rect = subSectionEl.getBoundingClientRect();
          const nextH = rect.bottom - ev.clientY;
          applyDocOutlineHeight(nextH, { persist: false });
        };
        const finish = () => {
          overlay.remove();
          document.body.classList.remove('study-doc-outline-resizing');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', finish);
          window.removeEventListener('blur', finish);
          if (docOutlineHeightPx > 0) applyDocOutlineHeight(docOutlineHeightPx, { persist: true });
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', finish);
        window.addEventListener('blur', finish);
      });
    }
    biliLangSelectEl.onchange = () => {
      const lang = biliLangSelectEl.value;
      if (lang) void fetchBilibiliSubtitles(state.biliUrl, lang);
    };

    subSearchEl.addEventListener('input', (e) => {
      state.filter = e.target.value || '';
      if (subClearEl) subClearEl.classList.toggle('hidden', !state.filter);
      renderSubList();
    });
    subSearchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.filter) {
        e.stopPropagation();
        clearSubtitleSearch();
      }
    });
    subClearEl.onclick = () => { clearSubtitleSearch(); };
    followPillEl.onclick = () => { resumeAutoFollow(); };
    undoBtnEl.onclick = () => { void undoRemoveVideo(); };

    subListEl.addEventListener('click', (e) => {
      if (state.subView === 'files' && !e.target.closest('.study-file-row')) {
        if (fileTreeSelectedPath) {
          fileTreeSelectedPath = '';
          syncFileTreeActiveHighlight();
        }
      }
    });
    const clearProgrammatic = () => {
      programmaticScrollUntil = 0;
      programmaticTargetTop = null;
    };
    subListEl.addEventListener('wheel', (e) => {
      clearProgrammatic();
      if (state.subView === 'cues' && e.deltaY < 0 && state.cues.length && autoFollow) pauseAutoFollow();
    }, { passive: true });
    subListEl.addEventListener('touchstart', clearProgrammatic, { passive: true });
    subListEl.addEventListener('pointerdown', clearProgrammatic, { passive: true });
    subListEl.addEventListener('scroll', () => {
      const curTop = subListEl.scrollTop || 0;
      const prevTop = lastScrollTop;
      lastScrollTop = curTop;
      if (subSectionEl) subSectionEl.classList.toggle('is-scrolled', curTop > 4);
      if (state.subView !== 'cues' || !state.cues.length) return;
      if (Date.now() <= programmaticScrollUntil && programmaticTargetTop !== null) {
        const movingToward = programmaticDir >= 0
          ? curTop >= prevTop - 1 && curTop <= programmaticTargetTop + 2
          : curTop <= prevTop + 1 && curTop >= programmaticTargetTop - 2;
        if (movingToward) return;
      }
      const activeRow = subListEl.querySelector('.study-cue.active');
      const scrolledUp = curTop < prevTop - 2;
      const outOfView = activeRow && (subListEl.clientHeight || 0) > 0 && (
        activeRow.offsetTop < curTop - 4 ||
        activeRow.offsetTop + activeRow.offsetHeight > curTop + subListEl.clientHeight + 4
      );
      if (autoFollow && (scrolledUp || outOfView)) {
        pauseAutoFollow();
      }
    }, { passive: true });

    // 面板级快捷键
    rootEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (addBarOpen && e.key === 'Escape') {
        e.preventDefault();
        toggleAddBar(false);
        return;
      }
      if (centerStageMode && e.key === 'Escape' && isFocusInVideoArea(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        void setCenterStageMode(false);
        return;
      }
      if (isTextEditingTarget(e.target)) return;
      if (state.mode === 'local' && (e.key === ' ' || e.code === 'Space')) {
        e.preventDefault();
        void togglePlayPause();
      } else if (state.mode === 'local' && e.key === 'ArrowLeft') {
        e.preventDefault();
        void seekRelative(-5);
      } else if (state.mode === 'local' && e.key === 'ArrowRight') {
        e.preventDefault();
        void seekRelative(5);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleCenterStageMode();
      } else if (state.mode === 'local' && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        toggleMute();
      } else if ((e.key === 'p' || e.key === 'P') && state.mode === 'local') {
        e.preventDefault();
        void togglePip();
      }
    });

    // 本地 video 事件
    videoEl.addEventListener('loadedmetadata', () => {
      if (suppressingVideoEvents || state.mode !== 'local' || !state.sourcePath) return;
      state.duration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      videoEl.playbackRate = state.speed;
      applyAudioToVideo();
      if (state.currentTime > 0 && state.currentTime < state.duration) {
        try { videoEl.currentTime = state.currentTime; } catch {}
      }
      const vid = activePlaylistVideo();
      if (vid && state.duration > 0) {
        vid.duration = Math.round(state.duration);
        void persistPlaylistCache();
      }
      syncUi();
    });
    videoEl.addEventListener('loadeddata', () => {
      if (suppressingVideoEvents || state.mode !== 'local' || !state.sourcePath) return;
      const vid = activePlaylistVideo();
      if (!vid || vid.cover) return;
      try {
        const vw = videoEl.videoWidth || 0;
        const vh = videoEl.videoHeight || 0;
        if (vw > 0 && vh > 0 && typeof document.createElement === 'function') {
          const canvas = document.createElement('canvas');
          canvas.width = 160;
          canvas.height = 90;
          const ctx = canvas.getContext?.('2d');
          if (ctx) {
            ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
            const dataUrl = normalizeCoverUrl(canvas.toDataURL('image/jpeg', 0.72));
            if (dataUrl) {
              vid.cover = dataUrl;
              void persistPlaylistCache();
              if (state.subView === 'videos') renderSubList();
            }
          }
        }
      } catch {}
    });
    videoEl.addEventListener('timeupdate', () => {
      if (suppressingVideoEvents || state.mode !== 'local' || !state.sourcePath) return;
      state.currentTime = videoEl.currentTime || 0;
      syncUi();
    });
    videoEl.addEventListener('play', () => {
      if (suppressingVideoEvents || state.mode !== 'local' || !state.sourcePath) return;
      state.paused = false;
      syncUi();
    });
    videoEl.addEventListener('pause', () => {
      if (suppressingVideoEvents || state.mode !== 'local' || !state.sourcePath) return;
      if (normPath(projectRoot()) !== normPath(loadedScopeRoot)) return;
      state.paused = true;
      syncUi();
      syncActiveIntoPlaylist({ touch: false });
      void persistPlaylistCache();
    });

    // 多文件拖放支持（视频区 + 列表区）
    const attachDropZone = (el) => {
      if (!el) return;
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.classList.add('dragover');
      });
      el.addEventListener('dragleave', () => el.classList.remove('dragover'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('dragover');
        if (e.dataTransfer?.files?.length) {
          void handleDroppedFiles(e.dataTransfer.files);
        }
      });
    };
    attachDropZone(mediaCardEl);
    attachDropZone(subListEl);

    attachDockObservers();
  }

  function syncBiliPolling({ skipImmediate = false } = {}) {
    clearInterval(biliPollTimer);
    biliPollTimer = null;
    if (scopeSwitching || !isStudyHostSpaceAllowed() || (scopeInitialized && normPath(projectRoot()) !== normPath(loadedScopeRoot))) {
      return;
    }
    if ((visible || centerStageMode || popoutMode) && state.mode === 'bilibili' && (biliActivated || popoutMode)) {
      if (!skipImmediate) void syncFromBilibili({ silent: true });
      biliPollTimer = setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        if (scopeSwitching || !isStudyHostSpaceAllowed() || (scopeInitialized && normPath(projectRoot()) !== normPath(loadedScopeRoot))) {
          return;
        }
        if ((visible || centerStageMode || popoutMode) && state.mode === 'bilibili' && (biliActivated || popoutMode)) {
          void syncFromBilibili({ silent: true });
        }
      }, 1500);
    }
  }

  function syncVisible(isVisible, { force = false } = {}) {
    visibilityKnown = true;
    visible = !!isVisible;
    if (!visible) {
      if (force) {
        if (centerStageMode) {
          void setCenterStageMode(false);
        }
        if (!popoutMode) void hideDockNow({ force: true });
      } else if (!centerStageMode && !popoutMode) {
        void hideDockNow();
      }
    } else {
      syncUi();
      flushPendingWhenVisible();
      scheduleDockSync();
    }
    syncBiliPolling();
  }

  function getState() {
    const activeIdx = findActiveCueIndex(state.currentTime);
    const activeCue = activeIdx >= 0 ? state.cues[activeIdx] : null;
    const vidId = activeVideoId();
    const scopeDir = cacheScopeInfo.scopeDir || '';
    const notesAbs = resolveTargetNotePath();
    return {
      mode: state.mode,
      title: state.title,
      sourcePath: state.sourcePath,
      biliUrl: state.biliUrl,
      currentTime: Math.round((state.currentTime || 0) * 100) / 100,
      currentTimeLabel: formatTime(state.currentTime),
      duration: Math.round((state.duration || 0) * 100) / 100,
      durationLabel: formatTime(state.duration),
      paused: state.paused,
      speed: state.speed,
      muted: state.muted,
      volume: state.volume,
      totalCues: state.cues.length,
      subtitleSource: state.subtitleSource,
      biliLanguage: state.biliLanguage,
      biliLanguages: state.biliLanguages,
      biliDock: state.biliDock,
      biliActivated,
      biliDockMounted,
      centerStageMode,
      centerHeightPx,
      popoutMode,
      popoutPinned,
      localCollapsed,
      withFrame: !!state.withFrame,
      addBarOpen,
      subView: state.subView,
      outlineCount: state.outline.length,
      outlineSource: state.outlineSource,
      autoFollow,
      biliPolling: !!biliPollTimer,
      filter: state.filter,
      activeCue: activeCue ? { from: activeCue.from, to: activeCue.to, time: formatTime(activeCue.from), text: activeCue.text } : null,
      cacheScopeId: cacheScopeInfo.scopeId,
      cacheScopeDir: scopeDir,
      playlistAbsPath: scopeDir ? joinPath(scopeDir, 'playlist.json') : '',
      transcriptCachePath: vidId ? transcriptCacheRel(vidId) : '',
      transcriptAbsPath: scopeDir && vidId ? joinPath(scopeDir, transcriptCacheRel(vidId)) : '',
      outlineCachePath: vidId ? outlineCacheRel(vidId) : '',
      outlineAbsPath: scopeDir && vidId ? joinPath(scopeDir, outlineCacheRel(vidId)) : '',
      notesRelPath: notesAbs ? toRelPath(notesAbs) : '',
      notesAbsPath: notesAbs,
      lastFrameRelPath: state.lastFrameRelPath,
      lastFrameAbsPath: state.lastFrameAbsPath,
      frameCount: state.frameCount,
      activeVideoId: vidId,
      playlist: playlist.videos.map((v) => ({ ...v })),
      boundNotePath: boundNoteAbsPath ? toRelPath(boundNoteAbsPath) : '',
      boundActiveVideoId: boundNoteActiveId || '',
      boundVideos: boundNoteVideos.map((v) => ({ ...v })),
      workbenchLayout: window.App?.getWorkbenchLayout?.() || document.body.dataset.workbenchLayout || 'default',
      projectRoot: projectRoot(),
      studyRoot: getStudyRoot(),
    };
  }

  function init() {
    if (initialized) return;
    initialized = true;
    loadAudioPrefs();
    renderPanelDom();
    syncUi();
    renderSubList();
    void loadScopePlaylist();
    pullDocOutlineFromHost();

    document.addEventListener('click', (e) => {
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (!/^(?:#study-seek=|study:\/\/seek\/)/i.test(href.trim())) return;
      const parsed = parseSeekTarget(href);
      if (!parsed) return;
      e.preventDefault();
      e.stopPropagation();
      void seekFromLink(parsed);
    }, true);

    document.addEventListener('keydown', (e) => {
      if (!centerStageMode || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'Escape') return;
      const modalOpen = !!(window.Modal?.stack?.length || document.querySelector('#modal-mask:not(.hidden), #ctx-menu:not(.hidden), dialog[open]'));
      if (modalOpen) return;
      const activeTarget = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isFocusInVideoArea(e.target) && !isFocusInVideoArea(activeTarget)) return;
      e.preventDefault();
      e.stopPropagation();
      void setCenterStageMode(false);
    }, true);

    try {
      window.myIDE?.fs?.onChanged?.((info) => {
        scheduleFsReload(info);
      });
    } catch {}

    try {
      window.myIDE?.study?.onFsChanged?.((info) => {
        scheduleFsReload(info);
      });
    } catch {}

    try {
      window.myIDE?.study?.onBiliDockKey?.((key) => {
        if (key === 'escape' && centerStageMode) {
          void setCenterStageMode(false);
          return;
        }
        if (typeof key === 'string' && key.startsWith('shortcut:')) {
          const id = key.slice('shortcut:'.length);
          const modalOpen = !!(window.Modal?.stack?.length || document.querySelector('dialog[open]'));
          if (id && !modalOpen && !window.Shortcuts?.isCapturing?.()) {
            window.Shortcuts?.execute?.(id);
          }
        }
      });
    } catch {}

    try {
      window.myIDE?.study?.onPopoutState?.(handlePopoutState);
      window.myIDE?.study?.onPopoutClosed?.(handlePopoutClosed);
      window.myIDE?.study?.onTranscribeProgress?.((info) => {
        if (!subTranscribing || !info) return;
        transcribeProgress = info;
        if (info.message) setStatus(info.message);
        const pctEl = subListEl?.querySelector('.study-asr-progress-pct');
        const barEl = subListEl?.querySelector('.study-asr-progress-bar');
        const descEl = subListEl?.querySelector('.study-sub-empty-desc');
        const pct = Math.max(0, Math.min(100, Number(info.progress) || 0));
        if (pctEl) pctEl.textContent = pct + '%';
        if (barEl) barEl.style.width = pct + '%';
        if (descEl && info.message) descEl.textContent = info.message;
      });
    } catch {}

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('unload', () => {
        clearInterval(biliPollTimer);
        biliPollTimer = null;
        clearTimeout(fsChangeTimer);
        fsChangeTimer = null;
        clearUndoState();
      });
    }
  }

  return {
    init,
    syncVisible,
    syncDock: syncDockNow,
    syncDockBounds,
    refreshMiniDockView,
    refreshOutline: () => refreshOutlineNow({ silent: false }),
    setMode,
    setBiliDock,
    setLocalCollapsed,
    setCenterStageMode,
    toggleCenterStageMode,
    setPopoutMode,
    togglePopoutMode,
    setPopoutPinned,
    setSubView,
    syncDocOutline,
    followDocOutline,
    getDocOutlineState: () => ({
      docKey: docOutlineState.docKey,
      count: docOutlineState.headings.length,
      activeIdx: docOutlineState.activeIdx,
      collapsed: docOutlinePanelCollapsed,
      filter: docOutlineState.filter,
    }),
    toggleAddBar,
    openAddVideoModal,
    closeAddVideoModal,
    openQuickNoteModal,
    closeQuickNoteModal,
    createVideoFolder,
    renameVideoFolder,
    deleteVideoFolder,
    moveVideoToFolder,
    toggleVideoFolder,
    getPlaylist: () => ({
      scopeId: cacheScopeInfo.scopeId,
      scopeDir: cacheScopeInfo.scopeDir,
      activeId: activeVideoId(),
      folders: playlist.folders.map((f) => ({ ...f })),
      videos: playlist.videos.map((v) => ({ ...v })),
    }),
    addVideosToPlaylist,
    switchVideo,
    renameVideo,
    removeVideo,
    undoRemoveVideo,
    onProjectChange,
    onStudyScopeChange,
    getStudyRoot,
    getActiveRoot: () => getStudyRoot(),
    refreshDirCard,
    flushPersistence,
    pauseIfNotPopout,
    pauseLocalMediaForPaths,
    releaseLocalMediaForPaths,
    refreshFileTree: () => refreshStudyFileTree({ silent: true, invalidateAll: true }),
    createStudyFile,
    createStudyNote,
    createStudyDir,
    renameStudyItem,
    deleteStudyItem,
    onActiveFileChange,
    parseStudyFrontmatter: parseStudyYaml,
    updateStudyFrontmatter: updateMarkdownStudyFrontmatter,
    parseSeekTarget,
    formatSeekLink,
    importLocalVideo,
    importSubtitleFile,
    parseSubtitleText,
    parseOutlineJson,
    buildQuickOutlineFromCues,
    generateQuickOutline,
    resolveOutlineDocPath,
    buildStructuredOutlineMarkdown,
    openOutlineDoc,
    insertOutlineIntoNotes,
    syncFromBilibili,
    fetchBilibiliSubtitles,
    transcribeSubtitles,
    cancelTranscribe,
    openBilibiliUrl,
    browseBilibiliToPick,
    openVideoInput,
    openBuiltinBrowser,
    dockBackToCorner,
    seek,
    seekRelative,
    seekFromLink,
    setPlaybackRate,
    togglePlayPause,
    toggleMute,
    setVolume,
    togglePip,
    addQuickNote,
    resumeAutoFollow,
    captureFrame,
    insertFrameIntoNotes,
    insertQuoteIntoNotes,
    openOrCreateArtifact,
    getTranscriptSlice,
    askAi,
    getState,
    formatTime,
    onChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  };
})();
window.StudyPanel = StudyPanel;
