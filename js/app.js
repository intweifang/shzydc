const config = window.APP_CONFIG || {};
const resources = Array.isArray(window.RESOURCE_POINTS) ? window.RESOURCE_POINTS : [];
console.log("RESOURCE_POINTS loaded:", resources.length);

const MOBILE_BREAKPOINT = 900;
const MOBILE_PANEL_ANIMATION_MS = 280;

// 区域色块统一为灰色，避免不同区域色块过于跳跃；
// 后续如需恢复彩色，只需要把 getRegionColor 改回按名称取色即可。
const REGION_FILL_COLOR = "#9CA3AF";
const REGION_STROKE_COLOR = "#6B7280";
const REGION_ACTIVE_STROKE_COLOR = "#374151";
const REGION_OUTSIDE_MASK_COLOR = "#ECEFF3";
const REGION_OUTSIDE_MASK_OPACITY = 0.96;
const REGION_TOWN_GAP_MASK_COLOR = "#0D2B4C";
const REGION_TOWN_GAP_MASK_OPACITY = 0.20;
const OUTSIDE_ADMIN_STROKE_COLOR = "#0D2B4C";
const OUTSIDE_ADMIN_FILL_COLOR = "#2563EB";
const OUTSIDE_ADMIN_FILL_OPACITY = 0.08;

// 镇内区域按钮预设：按图册顺序排列。
// 其他未列入的区域会自动补到后面；“其他区域”不再展示。
const TOWN_REGION_PRESETS = [
  "盈富公司",
  "新金环集团",
  "李子园村",
  "金光村",
  "祁连村",
  "春光村",
  "桃浦村",
  "新杨园区",
  "未来岛园区",
  "西北物流园区",
  "桃浦资产公司"
];

// 这三个业务片区在 GeoJSON 中没有单独边界。
// 点击它们时不再按“无边界区域”处理，而是用桃浦镇整体边界作为显示范围，
// 同时只显示该业务片区自己的资源点。
const TOWN_SCOPE_REGION_NAMES = ["盈富公司", "新金环集团", "桃浦资产公司"];

// 资源数据和 GeoJSON 中可能还保留旧名称，这里统一转成图册标准名称。
const REGION_NAME_ALIASES = {
  "盈富": "盈富公司",
  "金环": "新金环集团",
  "新杨工业园区": "新杨园区",
  "西北物流园": "西北物流园区",
  "桃浦资产": "桃浦资产公司"
};

const REGION_ORDER_INDEX = new Map(TOWN_REGION_PRESETS.map((name, index) => [name, index]));

function getStandardRegionName(name) {
  const clean = String(name || "").trim();
  return REGION_NAME_ALIASES[clean] || clean;
}

function getResourceSourceOrder(item) {
  const index = resources.indexOf(item);
  return index >= 0 ? index : Number.MAX_SAFE_INTEGER;
}

function getResourceSortKey(item) {
  const regionName = getStandardRegionName(item?.region);
  const regionOrder = REGION_ORDER_INDEX.has(regionName)
    ? REGION_ORDER_INDEX.get(regionName)
    : Number.MAX_SAFE_INTEGER - 1;
  return {
    regionOrder,
    sourceOrder: getResourceSourceOrder(item)
  };
}

function sortResourcesForFolder(list) {
  return [...list].sort((a, b) => {
    const ka = getResourceSortKey(a);
    const kb = getResourceSortKey(b);
    if (ka.regionOrder !== kb.regionOrder) return ka.regionOrder - kb.regionOrder;
    return ka.sourceOrder - kb.sourceOrder;
  });
}


// 镇外资源的预设行政区按钮。即使当前还没有对应点位，也会提前显示，便于后续补充数据。
const OUTSIDE_AREA_PRESETS = [
  "普陀区",
  "嘉定区",
  "松江区",
  "浦东新区",
  "静安区",
  "宝山区",
  "青浦区",
  "江苏省",
  "浙江省"
];

// 个别镇外二级按钮需要显示规划/人工确认数量时，在这里覆盖按钮数字。
const OUTSIDE_AREA_COUNT_OVERRIDES = {};

// 上海市内区县行政边界需要用上海市下级行政区或 adcode 精确命中；
// 否则高德直接搜“普陀区 / 宝山区 / 嘉定区”时，可能返回空边界或外省同名区。
const SHANGHAI_DISTRICT_AREAS = new Set(["普陀区", "嘉定区", "松江区", "浦东新区", "静安区", "宝山区", "青浦区"]);
const SHANGHAI_DISTRICT_ADCODES = {
  "静安区": "310106",
  "普陀区": "310107",
  "宝山区": "310113",
  "嘉定区": "310114",
  "浦东新区": "310115",
  "松江区": "310117",
  "青浦区": "310118"
};

let map;
let townPolygons = [];
let townBoundaryPaths = [];
let regionPolygons = [];
let regionLabels = [];
let resourceMarkers = [];
let townOutsideMask = null;
let townGapMask = null;
let outsideAdminPolygons = [];
let outsideAdminBoundaryCache = new Map();
let outsideAdminRequestSerial = 0;
let regionColorByName = new Map();
let activeRegion = null;
let activeGroup = null;
let activeOutsideArea = null;
let activeResourceId = null;
let keyword = "";
let geoRegions = null;
let resizeTimer = null;
let quickFilters = null;
let groupFilterButtons = null;
let regionFilterButtons = null;
let outsideAreaFilterButtons = null;
let regionMenuOpen = false;
let outsideMenuOpen = false;
let suppressNextMapBlankClickUntil = 0;

const panelSub = document.getElementById("panelSub");
const folderList = document.getElementById("folderList");
const popup = document.getElementById("popup");
const popupContent = document.getElementById("popupContent");

function hidePanelSubText() {
  if (!panelSub) return;
  panelSub.textContent = "";
  panelSub.style.display = "none";
  panelSub.setAttribute("aria-hidden", "true");
}

hidePanelSubText();


function isMobileLayout() {
  return window.innerWidth <= MOBILE_BREAKPOINT;
}

function updateControlOffsets() {
  const root = document.documentElement;
  const topbar = document.querySelector(".topbar");
  const filters = document.getElementById("quickFilters");
  const topbarBottom = Math.ceil((topbar?.getBoundingClientRect().bottom || 0) + 8);
  root.style.setProperty("--topbar-bottom", topbarBottom + "px");

  const filtersBottom = filters ? Math.ceil(filters.getBoundingClientRect().bottom + 8) : topbarBottom;
  root.style.setProperty("--map-control-bottom", Math.max(topbarBottom, filtersBottom) + "px");
}

function getTopOverlayPadding(extra = 24) {
  updateControlOffsets();

  // 移动端左侧二级按钮是竖排覆盖在地图左侧，不能把整列按钮高度都算进 fitView 顶部留白，
  // 否则选中区域会被高德自动挤到屏幕底部。这里只保留标题栏 + 第一行“镇内/镇外”按钮的安全高度。
  if (isMobileLayout()) {
    const topbar = document.querySelector(".topbar");
    const groupRow = document.getElementById("groupFilterButtons");
    const topbarBottom = topbar?.getBoundingClientRect().bottom || 0;
    const groupBottom = groupRow?.getBoundingClientRect().bottom || topbarBottom;
    return Math.ceil(Math.max(topbarBottom, groupBottom, 150) + extra);
  }

  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--map-control-bottom"));
  return Math.ceil((Number.isFinite(value) ? value : 120) + extra);
}

function getTownFitPadding() {
  // 高德 setFitView padding 顺序：[上、右、下、左]
  const top = getTopOverlayPadding(isMobileLayout() ? 14 : 12);
  return isMobileLayout() ? [Math.max(176, top), 24, 90, 24] : [Math.max(118, top), 70, 70, 390];
}

function getRegionFitPadding() {
  const top = getTopOverlayPadding(isMobileLayout() ? 14 : 12);
  // 移动端左侧竖排按钮会遮住地图左边，因此左侧多留一点；顶部不再按整列按钮高度计算。
  return isMobileLayout() ? [Math.max(184, top), 26, 104, 86] : [Math.max(126, top), 80, 80, 390];
}

function getGroupFitPadding() {
  const top = getTopOverlayPadding(isMobileLayout() ? 14 : 12);
  return isMobileLayout() ? [Math.max(184, top), 26, 104, 86] : [Math.max(126, top), 80, 90, 390];
}

function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHexColor(value) {
  const color = String(value ?? "").trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : "";
}

const preloadedImageUrls = new Set();

function getImageFallbackUrl(url) {
  const clean = String(url || "").trim();
  if (!clean) return "";
  if (/\.jpg$/i.test(clean)) return clean.replace(/\.jpg$/i, ".png");
  if (/\.jpeg$/i.test(clean)) return clean.replace(/\.jpeg$/i, ".png");
  if (/\.png$/i.test(clean)) return clean.replace(/\.png$/i, ".jpg");
  return "";
}

function preloadImage(url) {
  const clean = String(url || "").trim();
  if (!clean || preloadedImageUrls.has(clean)) return;
  preloadedImageUrls.add(clean);
  const image = new Image();
  image.decoding = "async";
  image.loading = "eager";
  image.onerror = () => {
    const fallback = getImageFallbackUrl(clean);
    if (fallback && !preloadedImageUrls.has(fallback)) preloadImage(fallback);
  };
  image.src = clean;
}

function preloadResourceImages(list, limit = 10) {
  if (!Array.isArray(list) || !list.length) return;
  list.slice(0, limit).forEach(item => {
    const firstImage = Array.isArray(item?.images) ? item.images[0] : "";
    preloadImage(firstImage);
  });
}


function getRegionColor(name, index = 0, props = {}) {
  return REGION_FILL_COLOR;
}

function getRegionColorByName(name) {
  const standardName = getStandardRegionName(name);
  if (regionColorByName.has(standardName)) return regionColorByName.get(standardName);
  const names = getRegionNames();
  const index = Math.max(0, names.indexOf(standardName));
  return getRegionColor(standardName, index);
}

function isTownScopeRegionName(regionName) {
  return TOWN_SCOPE_REGION_NAMES.includes(getStandardRegionName(regionName));
}

function createRegionLabelContent(name, color, active = false) {
  return '<div class="region-label ' + (active ? 'active' : '') + '" style="--region-color:' + escapeHTML(color) + '" data-name="' + escapeHTML(name) + '">' + escapeHTML(name) + '</div>';
}

function normalizeText(value) {
  return String(value ?? "").toLowerCase();
}

function suppressNextMapBlankClick(ms = 180) {
  suppressNextMapBlankClickUntil = Date.now() + ms;
}

function stopMapEvent(event) {
  suppressNextMapBlankClick();
  if (window.AMap?.Event?.stopPropagation && event) window.AMap.Event.stopPropagation(event);
  if (event && typeof event.stopPropagation === "function") event.stopPropagation();
  const originEvent = event?.originEvent || event?.domEvent || event?.originalEvent;
  if (originEvent && typeof originEvent.preventDefault === "function") originEvent.preventDefault();
  if (originEvent && typeof originEvent.stopPropagation === "function") originEvent.stopPropagation();
  if (originEvent && typeof originEvent.stopImmediatePropagation === "function") originEvent.stopImmediatePropagation();
}

function isAnyQuickMenuOpen() {
  return Boolean(regionMenuOpen || outsideMenuOpen);
}

function collapseQuickMenus(options = {}) {
  if (!isAnyQuickMenuOpen()) return false;
  regionMenuOpen = false;
  outsideMenuOpen = false;
  if (!activeRegion && !activeOutsideArea && !options.keepGroup) activeGroup = null;
  renderFolders();
  renderQuickFilters();
  return true;
}

function handleMapBlankClick(event) {
  if (Date.now() < suppressNextMapBlankClickUntil) {
    stopMapEvent(event);
    return;
  }
  closePopup();
  collapseQuickMenus();
}

function setMapDragEnabled(enabled) {
  if (!map || typeof map.setStatus !== "function") return;
  try {
    map.setStatus({ dragEnable: Boolean(enabled) });
  } catch (err) {
    console.warn("地图拖拽状态设置失败", err);
  }
}

function clearMapLimitBounds() {
  if (!map) return;
  try {
    if (typeof map.clearLimitBounds === "function") map.clearLimitBounds();
    else if (typeof map.setLimitBounds === "function") map.setLimitBounds(null);
  } catch (err) {
    console.warn("地图限制范围清除失败", err);
  }
}

function clearSingleViewLock() {
  setMapDragEnabled(true);
  clearMapLimitBounds();
}

function applySingleViewLock(bounds) {
  if (!map) return;
  if (bounds && typeof map.setLimitBounds === "function") {
    try {
      map.setLimitBounds(bounds);
    } catch (err) {
      console.warn("地图限制范围设置失败", err);
    }
  }
  // 不再锁死拖动：允许用户在目标范围附近小幅查看，但通过 limitBounds 防止一路拖到无关区域。
  setMapDragEnabled(true);
}

function normalizeLngLatPoint(point) {
  if (!point) return null;
  if (Array.isArray(point) && point.length >= 2) {
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
  }
  if (typeof point.getLng === "function" && typeof point.getLat === "function") {
    const lng = Number(point.getLng());
    const lat = Number(point.getLat());
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
  }
  if (typeof point === "object" && point !== null && "lng" in point && "lat" in point) {
    const lng = Number(point.lng);
    const lat = Number(point.lat);
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
  }
  return null;
}

function createLimitBoundsFromPoints(points, options = {}) {
  if (!window.AMap || !Array.isArray(points)) return null;

  const normalized = points
    .map(normalizeLngLatPoint)
    .filter(Boolean);
  if (!normalized.length) return null;

  const lngs = normalized.map(point => point[0]);
  const lats = normalized.map(point => point[1]);
  let minLng = Math.min(...lngs);
  let maxLng = Math.max(...lngs);
  let minLat = Math.min(...lats);
  let maxLat = Math.max(...lats);

  const lngSpan = Math.max(maxLng - minLng, 0.001);
  const latSpan = Math.max(maxLat - minLat, 0.001);
  const ratio = options.paddingRatio ?? 0.18;
  const minPadding = options.minPadding ?? 0.0025;
  const lngPadding = Math.max(lngSpan * ratio, minPadding);
  const latPadding = Math.max(latSpan * ratio, minPadding);

  minLng -= lngPadding;
  maxLng += lngPadding;
  minLat -= latPadding;
  maxLat += latPadding;

  try {
    return new AMap.Bounds(
      new AMap.LngLat(minLng, minLat),
      new AMap.LngLat(maxLng, maxLat)
    );
  } catch (err) {
    console.warn("地图限制范围计算失败", err);
    return null;
  }
}

function flattenPaths(paths) {
  if (!Array.isArray(paths)) return [];
  return paths.flatMap(path => Array.isArray(path) ? path : []);
}

function getTownLimitBounds() {
  return createLimitBoundsFromPoints(flattenPaths(townBoundaryPaths), { paddingRatio: 0.90, minPadding: 0.020 });
}

function getRegionLimitBounds(regionName) {
  if (isTownScopeRegionName(regionName)) return getTownLimitBounds();

  const regionPoints = regionPolygons
    .filter(item => item.name === regionName)
    .flatMap(item => item.path || []);
  if (regionPoints.length) return createLimitBoundsFromPoints(regionPoints, { paddingRatio: 1.20, minPadding: 0.018 });

  const markerPoints = resources
    .filter(item => isTownRegionResource(item, regionName) && matchKeyword(item))
    .map(item => item.lnglat)
    .filter(Boolean);
  return markerPoints.length
    ? createLimitBoundsFromPoints(markerPoints, { paddingRatio: 1.30, minPadding: 0.020 })
    : getTownLimitBounds();
}

function getOutsideAreaLimitBounds(areaName) {
  const adminBounds = getOutsideAdminLimitBounds(areaName);
  if (adminBounds) return adminBounds;

  const markerPoints = resources
    .filter(item => isOutsideAreaResource(item, areaName) && matchKeyword(item))
    .map(item => item.lnglat)
    .filter(Boolean);
  return markerPoints.length
    ? createLimitBoundsFromPoints(markerPoints, { paddingRatio: 1.30, minPadding: 0.020 })
    : null;
}

function getOutsideAdminLimitBounds(areaName) {
  const paths = outsideAdminBoundaryCache.get(areaName);
  if (!Array.isArray(paths) || !paths.length) return null;
  return createLimitBoundsFromPoints(flattenPaths(paths), { paddingRatio: 0.55, minPadding: 0.025 });
}

function getResourceContextLimitBounds(item) {
  if (getResourceGroup(item) === "镇外") return getOutsideAreaLimitBounds(getOutsideAreaForResource(item));
  if (isTownScopeRegionName(item.region)) return getTownLimitBounds();
  return getRegionLimitBounds(item.region);
}

function clampMapZoom(minZoom, maxZoom) {
  if (!map || typeof map.getZoom !== "function" || typeof map.setZoom !== "function") return;
  const currentZoom = map.getZoom();
  let nextZoom = currentZoom;
  if (Number.isFinite(minZoom) && nextZoom < minZoom) nextZoom = minZoom;
  if (Number.isFinite(maxZoom) && nextZoom > maxZoom) nextZoom = maxZoom;
  if (nextZoom !== currentZoom) map.setZoom(nextZoom);
}

function getAreaZoomOptions(areaName) {
  if (!isMobileLayout()) return {};
  const name = String(areaName || "").trim();
  if (name.endsWith("省")) return { minZoom: 6, maxZoom: 9 };
  if (SHANGHAI_DISTRICT_AREAS.has(name)) return { minZoom: 10, maxZoom: 12.8 };
  return { minZoom: 11.2, maxZoom: 14.2 };
}

function fitOverlays(overlays, padding, options = {}) {
  if (!map) return;
  clearSingleViewLock();
  if (!overlays || !overlays.length) return;

  const doFit = () => {
    clearSingleViewLock();
    map.setFitView(overlays, false, padding);
    window.setTimeout(() => {
      clampMapZoom(options.minZoom, options.maxZoom);
      if (options.lockBounds || options.lockView) {
        applySingleViewLock(options.lockBounds || null);
      }
    }, 90);
  };

  if (isMobileLayout() && window.closeMobilePanel) {
    window.closeMobilePanel();
    window.setTimeout(doFit, MOBILE_PANEL_ANIMATION_MS);
  } else {
    doFit();
  }
}

function setupMobilePanelDrawer() {
  const topbar = document.querySelector(".topbar");
  const panel = document.getElementById("panel");
  if (!topbar || !panel || document.getElementById("btnPanelToggle")) return;

  const btn = document.createElement("button");
  btn.id = "btnPanelToggle";
  btn.className = "tool-btn panel-toggle";
  btn.type = "button";
  btn.textContent = "资源总表";
  btn.setAttribute("aria-controls", "panel");
  btn.setAttribute("aria-expanded", "false");
  topbar.appendChild(btn);

  const mask = document.createElement("div");
  mask.id = "mobileMask";
  mask.className = "mobile-mask";
  document.body.appendChild(mask);

  function openPanel() {
    panel.classList.add("open");
    mask.classList.add("open");
    document.body.classList.add("mobile-panel-open");
    btn.setAttribute("aria-expanded", "true");
    panel.setAttribute("aria-hidden", "false");
  }

  function closePanel() {
    panel.classList.remove("open");
    mask.classList.remove("open");
    document.body.classList.remove("mobile-panel-open");
    btn.setAttribute("aria-expanded", "false");
    panel.setAttribute("aria-hidden", isMobileLayout() ? "true" : "false");
  }

  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (panel.classList.contains("open")) closePanel();
    else openPanel();
  });

  mask.addEventListener("click", closePanel);

  window.openMobilePanel = openPanel;
  window.closeMobilePanel = closePanel;
  closePanel();
}

function setupQuickFilterBar() {
  if (document.getElementById("quickFilters")) {
    quickFilters = document.getElementById("quickFilters");
    groupFilterButtons = document.getElementById("groupFilterButtons");
    regionFilterButtons = document.getElementById("regionFilterButtons");
    outsideAreaFilterButtons = document.getElementById("outsideAreaFilterButtons");
    updateControlOffsets();
    return;
  }

  const topbar = document.querySelector(".topbar");
  if (!topbar) return;

  quickFilters = document.createElement("div");
  quickFilters.id = "quickFilters";
  quickFilters.className = "quick-filters";
  quickFilters.setAttribute("aria-label", "资源显示筛选");
  quickFilters.innerHTML = `
    <div class="quick-filter-row group-filter-row" id="groupFilterButtons" aria-label="镇内镇外筛选"></div>
    <div class="quick-filter-row region-filter-row" id="regionFilterButtons" aria-label="镇内区域快速进入"></div>
    <div class="quick-filter-row outside-area-filter-row" id="outsideAreaFilterButtons" aria-label="镇外区域快速进入"></div>
  `;
  topbar.insertAdjacentElement("afterend", quickFilters);
  groupFilterButtons = document.getElementById("groupFilterButtons");
  regionFilterButtons = document.getElementById("regionFilterButtons");
  outsideAreaFilterButtons = document.getElementById("outsideAreaFilterButtons");
  updateControlOffsets();
}

function createFilterChip({ text, count, active, color, onClick, title }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "filter-chip" + (active ? " active" : "");
  if (color) button.style.setProperty("--chip-color", color);
  if (title) button.title = title;

  if (color) {
    const dot = document.createElement("span");
    dot.className = "chip-dot";
    button.appendChild(dot);
  }

  const label = document.createElement("span");
  label.className = "chip-label";
  label.textContent = text;
  button.appendChild(label);

  if (typeof count === "number") {
    const badge = document.createElement("span");
    badge.className = "chip-count";
    badge.textContent = count;
    button.appendChild(badge);
  }

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    suppressNextMapBlankClick();
    onClick?.();
  });
  return button;
}

function getGroupNames() {
  const preset = ["镇内", "镇外"];
  resources.forEach(item => {
    if (item.group && !preset.includes(item.group)) preset.push(item.group);
  });
  return preset;
}

function getOutsideAreaForResource(item) {
  const explicit = String(
    item.outsideArea ?? item.outside_area ?? item.district ?? item.area ?? item.区县 ?? ""
  ).trim();
  if (explicit) return explicit;

  const haystack = [item.name, item.region, item.type, item.address, item.desc]
    .map(value => String(value ?? ""))
    .join(" ");

  const directMatch = OUTSIDE_AREA_PRESETS.find(area => haystack.includes(area));
  if (directMatch) return directMatch;
  if (haystack.includes("江苏")) return "江苏省";
  if (haystack.includes("浙江")) return "浙江省";
  return "其他";
}

function pointInPolygon(lnglat, path) {
  if (!Array.isArray(lnglat) || lnglat.length < 2 || !Array.isArray(path) || path.length < 3) return false;
  const x = Number(lnglat[0]);
  const y = Number(lnglat[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;

  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const xi = Number(path[i][0]);
    const yi = Number(path[i][1]);
    const xj = Number(path[j][0]);
    const yj = Number(path[j][1]);
    const intersects = ((yi > y) !== (yj > y)) &&
      (x < (xj - xi) * (y - yi) / ((yj - yi) || Number.EPSILON) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function isLngLatInsideTown(lnglat) {
  if (!townBoundaryPaths.length) return null;
  return townBoundaryPaths.some(path => pointInPolygon(lnglat, path));
}

function hasOutsideAreaSignal(item) {
  const haystack = [item.name, item.region, item.type, item.address, item.desc]
    .map(value => String(value ?? ""))
    .join(" ");
  return OUTSIDE_AREA_PRESETS.some(area => haystack.includes(area)) ||
    haystack.includes("江苏") ||
    haystack.includes("浙江");
}

function getResourceGroup(item) {
  const explicit = String(item.group ?? item.组别 ?? item.category ?? "").trim();
  if (explicit) return explicit;

  const region = getStandardRegionName(item.region ?? item.区域 ?? "");
  const insideTown = isLngLatInsideTown(item.lnglat);

  // 没有手动 group 的点位，先按坐标判断是否落在桃浦镇边界内。
  // 这样“金环”等业务片区可以同时支持镇内点位和镇外区县点位，
  // 镇外二级按钮点击后会真正显示到对应普陀/松江/宝山/青浦等区域。
  if (insideTown === false && hasOutsideAreaSignal(item)) return "镇外";
  if (insideTown === true) return "镇内";

  // 坐标尚未可判定时，保留旧数据兼容：region 写在镇内预设里仍优先按镇内处理。
  if (TOWN_REGION_PRESETS.includes(region)) return "镇内";
  if (hasOutsideAreaSignal(item)) return "镇外";

  // 旧数据里如果没写 group，默认仍按镇内资源处理，避免点位被隐藏。
  return "镇内";
}

function isTownRegionResource(item, regionName) {
  return getResourceGroup(item) === "镇内" &&
    getStandardRegionName(item.region) === getStandardRegionName(regionName);
}

function isOutsideAreaResource(item, areaName) {
  return getResourceGroup(item) === "镇外" && getOutsideAreaForResource(item) === areaName;
}

function getOutsideAreaResources(areaName) {
  return resources.filter(item =>
    isOutsideAreaResource(item, areaName) &&
    matchKeyword(item)
  );
}

function setFilterMode(groupName) {
  const isTown = groupName === "镇内";
  const isOutside = groupName === "镇外";

  if ((isTown && regionMenuOpen && activeGroup === "镇内" && !activeRegion && !activeOutsideArea) ||
      (isOutside && outsideMenuOpen && activeGroup === "镇外" && !activeRegion && !activeOutsideArea)) {
    clearSelection();
    return;
  }

  activeGroup = groupName;
  activeRegion = null;
  activeOutsideArea = null;
  activeResourceId = null;
  regionMenuOpen = isTown;
  outsideMenuOpen = isOutside;
  closePopup();
  refreshRegionStyles();
  refreshMarkerVisibility();
  renderFolders();
  renderQuickFilters();
  fitTown();
}

function renderQuickFilters() {
  setupQuickFilterBar();
  if (!groupFilterButtons || !regionFilterButtons || !outsideAreaFilterButtons || !quickFilters) return;

  quickFilters.classList.toggle("region-menu-open", regionMenuOpen);
  quickFilters.classList.toggle("outside-menu-open", outsideMenuOpen);

  groupFilterButtons.innerHTML = "";
  getGroupNames().forEach(groupName => {
    let count;
    let title;
    let active;

    if (groupName === "镇内") {
      count = getRegionNames().length;
      title = "展开镇内区域按钮；点击具体区域后显示该区域资源点";
      active = Boolean(activeRegion || (activeGroup === "镇内" && regionMenuOpen));
    } else if (groupName === "镇外") {
      count = OUTSIDE_AREA_PRESETS.length;
      title = "展开镇外区域按钮；点击具体区县/省份后显示对应资源点";
      active = Boolean(activeOutsideArea || (activeGroup === "镇外" && outsideMenuOpen));
    } else {
      count = resources.filter(item => getResourceGroup(item) === groupName && matchKeyword(item)).length;
      title = `筛选${groupName}资源点`;
      active = activeGroup === groupName;
    }

    groupFilterButtons.appendChild(createFilterChip({
      text: groupName,
      count,
      active,
      onClick: () => setFilterMode(groupName),
      title
    }));
  });

  regionFilterButtons.innerHTML = "";
  if (regionMenuOpen) {
    getRegionNames().forEach(regionName => {
      const count = resources.filter(item => isTownRegionResource(item, regionName) && matchKeyword(item)).length;
      const color = getRegionColorByName(regionName);
      regionFilterButtons.appendChild(createFilterChip({
        text: regionName,
        count,
        color,
        active: activeRegion === regionName,
        onClick: () => {
          if (activeRegion === regionName) clearSelection();
          else selectRegion(regionName, { keepRegionMenu: true });
        },
        title: `进入${regionName}并显示该区域资源点`
      }));
    });
  }

  outsideAreaFilterButtons.innerHTML = "";
  if (outsideMenuOpen) {
    OUTSIDE_AREA_PRESETS.forEach(areaName => {
      const count = OUTSIDE_AREA_COUNT_OVERRIDES[areaName] ?? getOutsideAreaResources(areaName).length;
      outsideAreaFilterButtons.appendChild(createFilterChip({
        text: areaName,
        count,
        active: activeOutsideArea === areaName,
        onClick: () => {
          if (activeOutsideArea === areaName) clearSelection();
          else selectOutsideArea(areaName);
        },
        title: `显示镇外-${areaName}资源点`
      }));
    });
  }

  updateControlOffsets();
  window.requestAnimationFrame(updateControlOffsets);
}

function setupResizeHandling() {
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      updateControlOffsets();
      if (map) map.resize();
      if (!isMobileLayout() && window.closeMobilePanel) window.closeMobilePanel();
      if (activeResourceId) {
        const item = resources.find(r => r.id === activeResourceId);
        if (item) openPopup(item);
      }
    }, 180);
  });
}

init();

async function init() {
  showLoading("正在加载地图与区域数据...");
  setupMobilePanelDrawer();
  setupQuickFilterBar();
  setupResizeHandling();

  const cover = document.getElementById("cover");
  const enterBtn = document.getElementById("enterBtn");
  const btnFitTown = document.getElementById("btnFitTown");
  const popupClose = document.getElementById("popupClose");

  function hideCover() {
    cover?.classList.add("hidden");
  }

  enterBtn?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    hideCover();
  });
  cover?.addEventListener("click", (event) => {
    const target = event.target;
    if (target?.id === "cover" || target?.closest?.(".cover-picture")) hideCover();
  });
  btnFitTown?.addEventListener("click", () => {
    clearSelection();
  });
  popupClose?.addEventListener("click", (event) => {
    event.stopPropagation();
    closePopup();
  });
  if (!window.AMap) {
    showLoading("地图 API 加载失败：请检查高德 Key、网络连接，或通过网页服务器打开页面。");
    return;
  }

  map = new AMap.Map("map", {
    zoom: config.zoom || 12,
    center: config.center || [121.37, 31.28],
    viewMode: "2D",
    resizeEnable: true,
    mapStyle: config.mapStyle || "amap://styles/whitesmoke"
  });

  map.on("click", handleMapBlankClick);

  try {
    const [townGeo, regionGeo] = await Promise.all([
      loadGeoJSON(config.geojson?.townBoundary),
      loadGeoJSON(config.geojson?.internalRegions)
    ]);
    geoRegions = regionGeo;
    drawTownBoundary(townGeo);
    drawRegions(regionGeo);
    drawResources();
    refreshMarkerVisibility();
    renderFolders();
    renderQuickFilters();
    fitTown();
    hideLoading();
  } catch (err) {
    console.error(err);
    const message = err?.message ? `，错误信息：${err.message}` : "";
    showLoading(`数据加载失败：请确认通过网页服务器打开，而不是直接双击本地文件${message}`);
  }
}

async function loadGeoJSON(url) {
  if (!url) throw new Error("缺少 GeoJSON 地址");
  const res = await fetch(url);
  if (!res.ok) throw new Error("无法加载 " + url);
  return await res.json();
}

function showLoading(text) {
  let el = document.getElementById("loading");
  if (!el) {
    el = document.createElement("div");
    el.id = "loading";
    el.className = "loading";
    document.body.appendChild(el);
  }
  el.textContent = text;
}

function hideLoading() {
  const el = document.getElementById("loading");
  if (el) el.remove();
}

function polygonPathsFromGeometry(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") {
    return geometry.coordinates.map(ring => ring.map(p => [p[0], p[1]]));
  }
  if (geometry.type === "MultiPolygon") {
    const paths = [];
    geometry.coordinates.forEach(poly => {
      if (poly[0]) paths.push(poly[0].map(p => [p[0], p[1]]));
    });
    return paths;
  }
  return [];
}

function getFeatureName(feature) {
  const props = feature.properties || {};
  return (
    props.name_zh ||
    props.NAME_ZH ||
    props.Name_Zh ||
    props.name ||
    props.NAME ||
    props.Name ||
    props.名称 ||
    props.区域名称 ||
    props.region ||
    props.REGION ||
    "未命名区域"
  );
}

function getFeatureLabelPosition(feature) {
  const props = feature.properties || {};
  const lng = props.labelLng ?? props.label_lng ?? props.label_lon ?? props.center_lon ?? props.lon ?? props.lng ?? props.LNG;
  const lat = props.labelLat ?? props.label_lat ?? props.center_lat ?? props.lat ?? props.LAT;
  if (lng !== undefined && lat !== undefined && lng !== "" && lat !== "") return [Number(lng), Number(lat)];

  const paths = polygonPathsFromGeometry(feature.geometry);
  const points = paths.flat();
  if (!points.length) return config.center || [121.37, 31.28];

  let x = 0;
  let y = 0;
  points.forEach(p => {
    x += p[0];
    y += p[1];
  });
  return [x / points.length, y / points.length];
}

function drawTownBoundary(geojson) {
  removeOverlays(townPolygons);
  townPolygons = [];
  townBoundaryPaths = [];

  (geojson.features || []).forEach(feature => {
    polygonPathsFromGeometry(feature.geometry).forEach(path => {
      townBoundaryPaths.push(path);
      const polygon = new AMap.Polygon({
        path,
        strokeWeight: 3,
        strokeColor: "#ED3815",
        fillColor: "#ED3815",
        fillOpacity: 0.04,
        lineJoin: "round",
        zIndex: 10,
        bubble: false
      });
      map.add(polygon);
      townPolygons.push(polygon);
    });
  });
}

function drawRegions(geojson) {
  removeOverlays(regionPolygons);
  removeOverlays(regionLabels);
  regionPolygons = [];
  regionLabels = [];
  regionColorByName = new Map();

  const addedLabelNames = new Set();

  (geojson.features || []).forEach((feature, index) => {
    const props = feature.properties || {};
    const name = getStandardRegionName(getFeatureName(feature));
    const color = getRegionColor(name, index, props);
    if (!regionColorByName.has(name)) regionColorByName.set(name, color);

    polygonPathsFromGeometry(feature.geometry).forEach(path => {
      const polygon = new AMap.Polygon({
        path,
        strokeWeight: 2,
        strokeColor: color,
        fillColor: color,
        fillOpacity: 0.22,
        lineJoin: "round",
        cursor: "pointer",
        zIndex: 30,
        bubble: false
      });
      polygon.on("click", (event) => {
        stopMapEvent(event);
        if (activeRegion === name) clearSelection();
        else selectRegion(name);
      });
      map.add(polygon);
      regionPolygons.push({ name, polygon, color, path });
    });

    if (!addedLabelNames.has(name)) {
      addedLabelNames.add(name);
      const label = new AMap.Marker({
        position: getFeatureLabelPosition(feature),
        anchor: "center",
        content: createRegionLabelContent(name, color),
        cursor: "pointer",
        zIndex: 100,
        bubble: false
      });
      label.on("click", (event) => {
        stopMapEvent(event);
        if (activeRegion === name) clearSelection();
        else selectRegion(name);
      });
      map.add(label);
      regionLabels.push({ name, label, color });
    }
  });
}

function getMarkerLabelSide(item) {
  const side = String(item?.labelSide || item?.label_side || "").trim().toLowerCase();
  return side === "left" ? "left" : "right";
}

function createMarkerContent(item, dim = false) {
  const labelSide = getMarkerLabelSide(item);
  const classes = ["asset-marker", labelSide === "left" ? "label-left" : "label-right"];
  if (dim) classes.push("dim");
  if (activeResourceId === item.id) classes.push("active");
  if (keyword && matchKeyword(item)) classes.push("search-hit");

  const dotHTML = '<span class="asset-dot"></span>';
  const nameHTML = `<span class="asset-name">${escapeHTML(item.name)}</span>`;
  const innerHTML = labelSide === "left"
    ? `${nameHTML}${dotHTML}`
    : `${dotHTML}${nameHTML}`;

  return `
    <div class="${classes.join(" ")}" data-id="${escapeHTML(item.id)}">
      ${innerHTML}
    </div>
  `;
}

function drawResources() {
  removeOverlays(resourceMarkers);
  resourceMarkers = [];

  resources.forEach(item => {
    if (!item.lnglat || item.lnglat.length < 2) return;

    const labelSide = getMarkerLabelSide(item);
    const marker = new AMap.Marker({
      position: item.lnglat,
      anchor: labelSide === "left" ? "bottom-right" : "bottom-left",
      offset: labelSide === "left" ? new AMap.Pixel(6, 0) : new AMap.Pixel(-6, 0),
      content: createMarkerContent(item),
      cursor: "pointer",
      zIndex: 120,
      bubble: false
    });

    marker.on("click", (event) => {
      stopMapEvent(event);
      selectResource(item);
    });
    map.add(marker);
    resourceMarkers.push({ item, marker });
  });
}

function removeOverlays(list) {
  if (!map || !Array.isArray(list)) return;
  const overlays = list.map(x => x.polygon || x.label || x.marker || x).filter(Boolean);
  if (overlays.length) map.remove(overlays);
}

function matchKeyword(item) {
  if (!keyword) return true;
  const haystack = [item.id, item.seq, item.name, item.region, getResourceGroup(item), item.type, item.address, item.contact, item.desc]
    .map(normalizeText)
    .join(" ");
  return haystack.includes(normalizeText(keyword));
}

function getRegionResources(regionName) {
  return resources.filter(r =>
    isTownRegionResource(r, regionName) &&
    (!activeGroup || getResourceGroup(r) === activeGroup) &&
    matchKeyword(r)
  );
}

function getVisibleResources() {
  // 默认全镇总览时只展示区域边界，不展示任何资源点；
  // 点击“镇内/镇外”只展开二级按钮，不直接显示点位；
  // 点击镇内某个区域或镇外某个区县/省份后，才显示对应资源点。
  if (activeRegion) return resources.filter(r => isTownRegionResource(r, activeRegion) && matchKeyword(r));
  if (activeOutsideArea) return getOutsideAreaResources(activeOutsideArea);
  return [];
}

function getFilteredResources() {
  // 兼容旧逻辑调用：当前“地图可见资源点”以 getVisibleResources 为准。
  return getVisibleResources();
}

function getRegionNames() {
  const names = [];
  const seen = new Set();
  function addName(name) {
    const clean = getStandardRegionName(name);
    // “其他区域”不再作为镇内资源文件夹展示，也不计入“镇内”按钮数量。
    if (!clean || clean === "其他区域" || seen.has(clean)) return;
    seen.add(clean);
    names.push(clean);
  }

  // 右侧资源文件夹优先按图册顺序显示。GeoJSON 或资源数据里额外出现的区域，
  // 自动补在预设区域之后；“其他区域”不再展示，避免出现空文件夹。
  TOWN_REGION_PRESETS.forEach(addName);
  (geoRegions?.features || []).forEach(f => addName(getFeatureName(f)));
  resources.forEach(item => addName(getStandardRegionName(item.region)));

  return names;
}

function renderResourceFolder({ name, list, color, open, onOpen, emptyText = "暂无点位" }) {
  const folder = document.createElement("div");
  folder.className = "folder" + (open ? " open" : "");
  folder.innerHTML = `
    <div class="folder-head" role="button" tabindex="0" style="--region-color:${escapeHTML(color || REGION_FILL_COLOR)}">
      <div class="folder-title"><span class="folder-icon"></span><span>${escapeHTML(name)}</span></div>
      <span class="folder-count">${list.length}</span>
    </div>
    <div class="folder-body"></div>
  `;

  const folderHead = folder.querySelector(".folder-head");
  folderHead.addEventListener("click", onOpen);
  folderHead.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen();
    }
  });

  const body = folder.querySelector(".folder-body");
  const sortedList = sortResourcesForFolder(list);
  if (!sortedList.length) {
    body.innerHTML = `<div class="empty">${escapeHTML(emptyText)}</div>`;
  } else {
    sortedList.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "resource-row" + (activeResourceId === item.id ? " active" : "");
      row.innerHTML = `
        <div class="resource-seq">${escapeHTML(index + 1)}</div>
        <div>
          <div class="resource-name">${escapeHTML(item.name)}</div>
          <div class="resource-meta">${escapeHTML(item.type || "未分类")} · ${escapeHTML(item.address || "")}</div>
        </div>
      `;
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        suppressNextMapBlankClick();
        selectResource(item);
      });
      body.appendChild(row);
    });
  }

  folderList.appendChild(folder);
}

function renderFolders() {
  if (!folderList) return;
  hidePanelSubText();
  folderList.innerHTML = "";

  if (activeOutsideArea || (activeGroup === "镇外" && outsideMenuOpen)) {
    const areaNames = activeOutsideArea ? [activeOutsideArea] : OUTSIDE_AREA_PRESETS;
    areaNames.forEach(areaName => {
      const list = getOutsideAreaResources(areaName);
      renderResourceFolder({
        name: `镇外-${areaName}`,
        list,
        color: "#0d2b4c",
        open: activeOutsideArea === areaName,
        onOpen: () => {
          if (activeOutsideArea === areaName) clearSelection();
          else selectOutsideArea(areaName);
        },
        emptyText: "当前暂无该区域点位"
      });
    });
  } else {
    const regionNames = getRegionNames();
    regionNames.forEach(regionName => {
      const list = getRegionResources(regionName);
      const regionColor = getRegionColorByName(regionName);
      renderResourceFolder({
        name: regionName,
        list,
        color: regionColor,
        open: activeRegion === regionName,
        onOpen: () => {
          if (activeRegion === regionName) clearSelection();
          else selectRegion(regionName);
        }
      });
    });
  }

}

function selectRegion(regionName, options = {}) {
  activeRegion = regionName;
  activeGroup = null;
  activeOutsideArea = null;
  activeResourceId = null;
  regionMenuOpen = Boolean(options.keepRegionMenu);
  outsideMenuOpen = false;
  closePopup();
  refreshRegionStyles();
  refreshMarkerVisibility();
  renderFolders();
  renderQuickFilters();

  const lockBounds = getRegionLimitBounds(regionName);

  if (isTownScopeRegionName(regionName)) {
    fitTown({ lockToTown: true });
    return;
  }

  const polys = regionPolygons.filter(r => r.name === regionName).map(r => r.polygon);
  if (polys.length) {
    fitOverlays(polys, getRegionFitPadding(), { lockBounds, minZoom: isMobileLayout() ? 12 : undefined, maxZoom: isMobileLayout() ? 14.2 : undefined });
  } else {
    const markers = resourceMarkers
      .filter(({ item }) => isTownRegionResource(item, regionName) && matchKeyword(item))
      .map(({ marker }) => marker);
    if (markers.length) fitOverlays(markers, getRegionFitPadding(), { lockBounds, minZoom: isMobileLayout() ? 12 : undefined, maxZoom: isMobileLayout() ? 14.2 : undefined });
    else fitTown({ lockToTown: true });
  }
}

function selectGroup(groupName, options = {}) {
  // 兼容旧调用：镇内/镇外主按钮现在只负责展开二级按钮，不直接显示资源点或跳转到点位。
  setFilterMode(groupName);
}

function selectOutsideArea(areaName) {
  activeOutsideArea = areaName;
  activeRegion = null;
  activeGroup = null;
  activeResourceId = null;
  regionMenuOpen = false;
  outsideMenuOpen = true;
  closePopup();
  refreshRegionStyles();
  refreshMarkerVisibility();
  renderFolders();
  renderQuickFilters();

  const areaMarkers = resourceMarkers
    .filter(({ item }) => isOutsideAreaResource(item, areaName) && matchKeyword(item))
    .map(({ marker }) => marker);

  showOutsideAdminBoundary(areaName).then(adminOverlays => {
    if (activeOutsideArea !== areaName) return;

    const overlays = [...adminOverlays, ...areaMarkers];
    const lockBounds = getOutsideAreaLimitBounds(areaName);

    if (overlays.length) {
      fitOverlays(overlays, getGroupFitPadding(), { lockBounds, lockView: true, ...getAreaZoomOptions(areaName) });
    } else {
      clearSingleViewLock();
    }
  });
}

function clearSelection() {
  activeRegion = null;
  activeGroup = null;
  activeOutsideArea = null;
  activeResourceId = null;
  regionMenuOpen = false;
  outsideMenuOpen = false;
  closePopup();
  refreshRegionStyles();
  refreshMarkerVisibility();
  renderFolders();
  renderQuickFilters();
  if (isMobileLayout() && window.closeMobilePanel) window.closeMobilePanel();
  fitTown();
}

function selectResource(item) {
  activeGroup = null;
  const isOutsideResource = getResourceGroup(item) === "镇外";
  const selectedOutsideArea = isOutsideResource ? getOutsideAreaForResource(item) : null;

  if (isOutsideResource) {
    activeRegion = null;
    activeOutsideArea = selectedOutsideArea;
    regionMenuOpen = false;
    // 点击镇外资源点后，也像镇内资源点一样收起二级按钮栏，只保留已选中状态与右侧列表。
    outsideMenuOpen = false;
  } else {
    activeRegion = getStandardRegionName(item.region);
    activeOutsideArea = null;
    regionMenuOpen = false;
    outsideMenuOpen = false;
  }
  activeResourceId = item.id;
  refreshRegionStyles();
  refreshMarkerVisibility();
  renderFolders();
  renderQuickFilters();

  if (isOutsideResource && selectedOutsideArea) {
    showOutsideAdminBoundary(selectedOutsideArea);
  }

  const showSelectedResource = () => {
    const lockBounds = getResourceContextLimitBounds(item);
    clearSingleViewLock();
    const targetZoom = isMobileLayout() ? Math.max(Math.min(map.getZoom() + 1.2, 14.3), 13.2) : Math.max(map.getZoom(), 15);
    map.setZoomAndCenter(targetZoom, item.lnglat);
    window.setTimeout(() => {
      applySingleViewLock(lockBounds);
      openPopup(item);
    }, 80);
  };

  if (isMobileLayout() && window.closeMobilePanel) {
    window.closeMobilePanel();
    window.setTimeout(showSelectedResource, MOBILE_PANEL_ANIMATION_MS);
  } else {
    showSelectedResource();
  }
}

function setOverlayVisible(overlay, visible) {
  if (!overlay) return;
  if (visible && typeof overlay.show === "function") overlay.show();
  else if (!visible && typeof overlay.hide === "function") overlay.hide();
}

function closeRing(path) {
  const ring = (path || []).map(point => [Number(point[0]), Number(point[1])]);
  if (!ring.length) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring;
}

function getWorldMaskOuterRing() {
  // 覆盖上海及周边足够大的矩形，用边界作为洞口挖空。
  return closeRing([
    [60, 0],
    [150, 0],
    [150, 60],
    [60, 60]
  ]);
}

function getTownOutsideMaskPaths() {
  const townHoles = townBoundaryPaths
    .map(path => closeRing(path))
    .filter(path => path.length >= 4);
  if (!townHoles.length) return null;
  return [getWorldMaskOuterRing(), ...townHoles];
}

function getTownGapMaskPaths(regionName) {
  if (!regionName || isTownScopeRegionName(regionName)) return null;

  const townRings = townBoundaryPaths
    .map(path => closeRing(path))
    .filter(path => path.length >= 4);
  const regionHoles = regionPolygons
    .filter(item => item.name === regionName)
    .map(item => closeRing(item.path))
    .filter(path => path.length >= 4);

  if (!townRings.length || !regionHoles.length) return null;

  // 桃浦镇范围作为底，当前选中的区作为洞口；
  // 这样镇外被完全遮住，镇内非当前区只加半透明掩膜，当前区保持不遮挡。
  return [townRings[0], ...regionHoles];
}

function handleMaskClick(event) {
  stopMapEvent(event);
  closePopup();
  collapseQuickMenus();
}

function setPolygonPathAndShow(polygon, paths) {
  polygon.setPath(paths);
  polygon.show();
}

function updateTownRegionMasks(regionName) {
  if (!map) return;

  const outsidePaths = regionName ? getTownOutsideMaskPaths() : null;
  if (!outsidePaths) {
    if (townOutsideMask) townOutsideMask.hide();
  } else if (!townOutsideMask) {
    townOutsideMask = new AMap.Polygon({
      path: outsidePaths,
      strokeOpacity: 0,
      strokeWeight: 0,
      fillColor: REGION_OUTSIDE_MASK_COLOR,
      fillOpacity: REGION_OUTSIDE_MASK_OPACITY,
      zIndex: 44,
      bubble: false
    });
    townOutsideMask.on("click", handleMaskClick);
    map.add(townOutsideMask);
  } else {
    townOutsideMask.setOptions({
      fillColor: REGION_OUTSIDE_MASK_COLOR,
      fillOpacity: REGION_OUTSIDE_MASK_OPACITY,
      strokeOpacity: 0,
      strokeWeight: 0,
      zIndex: 44
    });
    setPolygonPathAndShow(townOutsideMask, outsidePaths);
  }

  const gapPaths = regionName ? getTownGapMaskPaths(regionName) : null;
  if (!gapPaths) {
    if (townGapMask) townGapMask.hide();
  } else if (!townGapMask) {
    townGapMask = new AMap.Polygon({
      path: gapPaths,
      strokeOpacity: 0,
      strokeWeight: 0,
      fillColor: REGION_TOWN_GAP_MASK_COLOR,
      fillOpacity: REGION_TOWN_GAP_MASK_OPACITY,
      zIndex: 46,
      bubble: false
    });
    townGapMask.on("click", handleMaskClick);
    map.add(townGapMask);
  } else {
    townGapMask.setOptions({
      fillColor: REGION_TOWN_GAP_MASK_COLOR,
      fillOpacity: REGION_TOWN_GAP_MASK_OPACITY,
      strokeOpacity: 0,
      strokeWeight: 0,
      zIndex: 46
    });
    setPolygonPathAndShow(townGapMask, gapPaths);
  }
}

function normalizeAdminBoundaryPath(boundary) {
  if (!boundary) return [];

  if (typeof boundary === "string") {
    return boundary
      .split(";")
      .map(pair => pair.split(",").map(Number))
      .filter(point => point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]));
  }

  if (!Array.isArray(boundary)) return [];
  return boundary
    .map(point => {
      if (Array.isArray(point)) return [Number(point[0]), Number(point[1])];
      if (point && typeof point.getLng === "function" && typeof point.getLat === "function") {
        return [Number(point.getLng()), Number(point.getLat())];
      }
      if (point && typeof point === "object" && "lng" in point && "lat" in point) {
        return [Number(point.lng), Number(point.lat)];
      }
      return null;
    })
    .filter(point => point && Number.isFinite(point[0]) && Number.isFinite(point[1]));
}

function getDistrictName(district) {
  return String(
    district?.name ??
    district?.districtName ??
    district?.cityname ??
    district?.adname ??
    ""
  ).trim();
}

function getDistrictAdcode(district) {
  return String(district?.adcode ?? district?.citycode ?? "").trim();
}

function getDistrictChildren(district) {
  const children = [];
  if (Array.isArray(district?.districtList)) children.push(...district.districtList);
  if (Array.isArray(district?.districts)) children.push(...district.districts);
  return children;
}

function getDistrictBoundaryPaths(district) {
  const boundaries = district?.boundaries || district?.boundary || [];
  if (!Array.isArray(boundaries)) return [];
  return boundaries
    .map(normalizeAdminBoundaryPath)
    .filter(path => path.length >= 3);
}

function isTargetOutsideDistrict(district, areaName) {
  const targetName = String(areaName || "").trim();
  const name = getDistrictName(district);
  const adcode = getDistrictAdcode(district);
  const targetAdcode = SHANGHAI_DISTRICT_ADCODES[targetName];

  if (targetAdcode) {
    // 上海市内区县必须优先按 310 开头的 adcode 精确命中，避免同名区误匹配。
    return adcode === targetAdcode || (name === targetName && (!adcode || adcode.startsWith("310")));
  }

  return name === targetName || name.includes(targetName) || targetName.includes(name);
}

function findTargetOutsideDistrict(districtList, areaName) {
  const queue = Array.isArray(districtList) ? [...districtList] : [];
  let fallback = null;

  while (queue.length) {
    const district = queue.shift();
    if (isTargetOutsideDistrict(district, areaName)) {
      const paths = getDistrictBoundaryPaths(district);
      if (paths.length) return district;
      if (!fallback) fallback = district;
    }
    queue.push(...getDistrictChildren(district));
  }

  return fallback;
}

function getOutsideAdminSearchAttempts(areaName) {
  const name = String(areaName || "").trim();
  if (!name) return [];

  if (SHANGHAI_DISTRICT_AREAS.has(name)) {
    const adcode = SHANGHAI_DISTRICT_ADCODES[name];
    const attempts = [
      // 先查上海市并下钻到区县，保留原来镇外省级边界逻辑不动。
      { keyword: "上海市", options: { subdistrict: 2, extensions: "all", level: "city" } }
    ];
    if (adcode) attempts.push({ keyword: adcode, options: { subdistrict: 0, extensions: "all", level: "district" } });
    attempts.push(
      { keyword: name, options: { subdistrict: 0, extensions: "all", level: "district" } },
      { keyword: `上海市${name}`, options: { subdistrict: 0, extensions: "all", level: "district" } }
    );
    return attempts;
  }

  const level = name.endsWith("省") ? "province" : "district";
  return [
    { keyword: name, options: { subdistrict: 0, extensions: "all", level } },
    { keyword: name, options: { subdistrict: 1, extensions: "all" } }
  ];
}

function pickOutsideAdminBoundaryPaths(result, areaName) {
  const districtList = result?.districtList || [];
  if (!districtList.length) return [];

  const targetDistrict = findTargetOutsideDistrict(districtList, areaName);
  const targetPaths = targetDistrict ? getDistrictBoundaryPaths(targetDistrict) : [];
  if (targetPaths.length) return targetPaths;

  // 非上海区县沿用原来的取首个结果逻辑，保证江苏省、浙江省等省级边界不被影响。
  if (!SHANGHAI_DISTRICT_AREAS.has(String(areaName || "").trim())) {
    return getDistrictBoundaryPaths(districtList[0]);
  }

  return [];
}

function loadOutsideAdminBoundary(areaName) {
  if (outsideAdminBoundaryCache.has(areaName)) {
    return Promise.resolve(outsideAdminBoundaryCache.get(areaName));
  }

  return new Promise(resolve => {
    if (!window.AMap) {
      outsideAdminBoundaryCache.set(areaName, []);
      resolve([]);
      return;
    }

    const runSearch = () => {
      if (!AMap.DistrictSearch) {
        console.warn("未加载 AMap.DistrictSearch，无法获取镇外行政边界");
        outsideAdminBoundaryCache.set(areaName, []);
        resolve([]);
        return;
      }

      const attempts = getOutsideAdminSearchAttempts(areaName);
      let index = 0;
      let lastStatus = "";
      let lastResult = null;

      const runNextAttempt = () => {
        if (index >= attempts.length) {
          console.warn(`未获取到 ${areaName} 的行政边界`, lastStatus, lastResult);
          outsideAdminBoundaryCache.set(areaName, []);
          resolve([]);
          return;
        }

        const attempt = attempts[index++];
        let districtSearch;
        try {
          districtSearch = new AMap.DistrictSearch(attempt.options);
        } catch (err) {
          console.warn("行政区划查询初始化失败", attempt, err);
          runNextAttempt();
          return;
        }

        districtSearch.search(attempt.keyword, (status, result) => {
          lastStatus = status;
          lastResult = result;
          const paths = pickOutsideAdminBoundaryPaths(result, areaName);

          if (status === "complete" && paths.length) {
            outsideAdminBoundaryCache.set(areaName, paths);
            resolve(paths);
            return;
          }

          runNextAttempt();
        });
      };

      runNextAttempt();
    };

    if (AMap.DistrictSearch) runSearch();
    else if (typeof AMap.plugin === "function") AMap.plugin("AMap.DistrictSearch", runSearch);
    else {
      outsideAdminBoundaryCache.set(areaName, []);
      resolve([]);
    }
  });
}

function removeOutsideAdminBoundaryOverlays() {
  removeOverlays(outsideAdminPolygons);
  outsideAdminPolygons = [];
}

function clearOutsideAdminBoundary() {
  outsideAdminRequestSerial += 1;
  removeOutsideAdminBoundaryOverlays();
}

function drawOutsideAdminBoundary(areaName, paths) {
  removeOutsideAdminBoundaryOverlays();
  if (!map || !Array.isArray(paths) || !paths.length) return [];

  paths.forEach(path => {
    const polygon = new AMap.Polygon({
      path,
      strokeWeight: 3,
      strokeColor: OUTSIDE_ADMIN_STROKE_COLOR,
      fillColor: OUTSIDE_ADMIN_FILL_COLOR,
      fillOpacity: OUTSIDE_ADMIN_FILL_OPACITY,
      lineJoin: "round",
      zIndex: 58,
      bubble: false
    });
    polygon.on("click", (event) => {
      stopMapEvent(event);
      closePopup();
    });
    map.add(polygon);
    outsideAdminPolygons.push({ name: areaName, polygon, path });
  });

  return outsideAdminPolygons.map(item => item.polygon);
}

function showOutsideAdminBoundary(areaName) {
  const requestSerial = outsideAdminRequestSerial + 1;
  outsideAdminRequestSerial = requestSerial;
  removeOutsideAdminBoundaryOverlays();

  return loadOutsideAdminBoundary(areaName).then(paths => {
    if (requestSerial !== outsideAdminRequestSerial || activeOutsideArea !== areaName) return [];
    return drawOutsideAdminBoundary(areaName, paths);
  });
}

function refreshRegionStyles() {
  const isOutsideAreaView = Boolean(activeOutsideArea);
  const isSingleRegionView = Boolean(activeRegion);
  const isTownScopeView = isSingleRegionView && isTownScopeRegionName(activeRegion);

  if (isOutsideAreaView) {
    updateTownRegionMasks(null);
    townPolygons.forEach(polygon => setOverlayVisible(polygon, false));
    regionPolygons.forEach(({ polygon }) => setOverlayVisible(polygon, false));
    regionLabels.forEach(({ label }) => setOverlayVisible(label, false));
    return;
  }

  clearOutsideAdminBoundary();
  updateTownRegionMasks(isSingleRegionView ? activeRegion : null);

  townPolygons.forEach(polygon => {
    setOverlayVisible(polygon, true);

    if (isSingleRegionView) {
      polygon.setOptions({
        strokeWeight: isTownScopeView ? 4 : 3,
        strokeColor: isTownScopeView ? REGION_ACTIVE_STROKE_COLOR : "#ED3815",
        fillColor: isTownScopeView ? REGION_FILL_COLOR : "#ED3815",
        fillOpacity: isTownScopeView ? 0.12 : 0,
        zIndex: 70
      });
    } else {
      polygon.setOptions({
        strokeWeight: 3,
        strokeColor: "#ED3815",
        fillColor: "#ED3815",
        fillOpacity: 0.04,
        zIndex: 10
      });
    }
  });

  regionPolygons.forEach(({ name, polygon }) => {
    const isActive = activeRegion === name;
    const shouldShow = !isSingleRegionView || (!isTownScopeView && isActive);
    setOverlayVisible(polygon, shouldShow);

    if (!shouldShow) return;
    polygon.setOptions({
      fillColor: REGION_FILL_COLOR,
      fillOpacity: isSingleRegionView ? 0.18 : 0.24,
      strokeWeight: isActive ? 4 : 2,
      strokeColor: isActive ? REGION_ACTIVE_STROKE_COLOR : REGION_STROKE_COLOR,
      zIndex: isActive ? 80 : 30
    });
  });

  regionLabels.forEach(({ name, label }) => {
    const isActive = activeRegion === name;
    const shouldShow = !isSingleRegionView || (!isTownScopeView && isActive);
    setOverlayVisible(label, shouldShow);
    if (shouldShow) label.setContent(createRegionLabelContent(name, REGION_FILL_COLOR, isActive));
  });
}

function refreshMarkerVisibility() {
  const visibleItems = [];
  resourceMarkers.forEach(({ item, marker }) => {
    // 未选择具体区域/镇外区县时隐藏全部资源点；
    // 点击镇内某个区域后显示该区域点位；点击镇外某个区县/省份后显示对应镇外点位。
    const visible = (
      (activeRegion && isTownRegionResource(item, activeRegion)) ||
      (activeOutsideArea && isOutsideAreaResource(item, activeOutsideArea))
    ) && matchKeyword(item);
    if (visible) {
      marker.show();
      visibleItems.push(item);
    } else {
      marker.hide();
    }
    marker.setContent(createMarkerContent(item, !visible));
  });
  // 区域/镇外区县切换后提前加载前几个点位的首图，减少点击弹窗时的等待感。
  window.setTimeout(() => preloadResourceImages(visibleItems, 12), 0);
}

function openPopup(item) {
  if (!popup || !popupContent || !map) return;
  const imageUrl = item.images && item.images.length ? item.images[0] : "";
  const fallbackImageUrl = getImageFallbackUrl(imageUrl);
  const img = imageUrl
    ? `<img class="popup-image" src="${escapeHTML(imageUrl)}" ${fallbackImageUrl ? `data-fallback-src="${escapeHTML(fallbackImageUrl)}"` : ""} loading="eager" decoding="async" alt="${escapeHTML(item.name)}" />`
    : "";
  if (imageUrl) preloadImage(imageUrl);
  popupContent.innerHTML = `
    <div class="popup-title">${escapeHTML(item.name)}</div>
    <div class="popup-meta">
      <div><b>所属区域：</b>${escapeHTML(item.region || "")}</div>
      <div><b>类型：</b>${escapeHTML(item.type || "")}</div>
      <div><b>地址：</b>${escapeHTML(item.address || "")}</div>
      ${item.contact ? `<div><b>联系方式：</b>${escapeHTML(item.contact)}</div>` : ""}
    </div>
    <div class="popup-desc">${escapeHTML(item.desc || "暂无简介").replace(/\n/g, "<br>")}</div>
    ${img}
  `;

  const popupImage = popupContent.querySelector(".popup-image");
  if (popupImage) {
    popupImage.addEventListener("error", () => {
      const fallback = popupImage.dataset.fallbackSrc || "";
      if (fallback && popupImage.dataset.triedFallback !== "1") {
        popupImage.dataset.triedFallback = "1";
        popupImage.src = fallback;
        preloadImage(fallback);
      } else {
        popupImage.style.display = "none";
      }
    });
  }

  if (isMobileLayout()) {
    popup.style.left = "";
    popup.style.top = "";
  } else {
    const pixel = map.lngLatToContainer(item.lnglat);
    const popupWidth = 310;
    const popupHeight = 270;
    popup.style.left = Math.min(window.innerWidth - popupWidth - 18, Math.max(12, pixel.x + 18)) + "px";
    popup.style.top = Math.min(window.innerHeight - popupHeight - 18, Math.max(70, pixel.y + 8)) + "px";
  }
  popup.classList.add("open");
}

function closePopup() {
  popup?.classList.remove("open");
}

function getTownOverviewOverlays() {
  if (townPolygons.length) return [...townPolygons];
  const regionOverlays = regionPolygons.map(item => item.polygon).filter(Boolean);
  if (regionOverlays.length) return regionOverlays;
  return resourceMarkers.map(item => item.marker).filter(Boolean);
}

function fitTown(options = {}) {
  const all = getTownOverviewOverlays();
  const fitOptions = {
    ...(options.lockToTown ? { lockBounds: getTownLimitBounds() } : {}),
    ...(isMobileLayout() ? { minZoom: 11.2, maxZoom: 13.2 } : {})
  };
  fitOverlays(all, getTownFitPadding(), fitOptions);
}
