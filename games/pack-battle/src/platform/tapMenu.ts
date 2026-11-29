// TapTap H5 右上角胶囊（··· / ◎）避让：只在 TapTap 构建里生效
// 有 tap.getMenuButtonBoundingClientRect 就按它算；拿不到时按实测（安卓真机胶囊在 CSS 31–61 px）保守留出

interface MenuRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

const GAP = 6;
/** 拿不到接口时：状态栏下限 + 胶囊高度 + 间距 */
const FALLBACK_STATUS = 30;
const FALLBACK_CAPSULE = 32;

let cached: number | null = null;

function menuRect(): MenuRect | null {
  const tap = (globalThis as unknown as { tap?: { getMenuButtonBoundingClientRect?(): MenuRect } }).tap;
  try {
    const r = tap?.getMenuButtonBoundingClientRect?.();
    if (r && r.bottom > 0 && r.height > 0 && r.bottom < 200) return r;
  } catch {
    /* 接口不可用时走兜底 */
  }
  return null;
}

/** 顶部要让出的高度（CSS 像素），已含系统安全区 */
export function tapTopInset(safeTop: number): number {
  if (import.meta.env.MODE !== 'tap') return safeTop;
  if (cached === null) {
    const r = menuRect();
    cached = r ? r.bottom + GAP : -1;
  }
  if (cached > 0) return Math.max(safeTop, cached);
  return Math.max(safeTop, FALLBACK_STATUS) + FALLBACK_CAPSULE + GAP;
}
