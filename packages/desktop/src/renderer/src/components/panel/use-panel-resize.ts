import { useCallback, useEffect, useRef, useState } from "react";

/** 三个 tab 共用一份宽度记忆；旧的分面板 key 只做一次兜底迁移 */
const WIDTH_KEY = "percho_right_panel_width";
const LEGACY_WIDTH_KEY = "percho_diff_sidebar_width";
const MIN_WIDTH = 360;
const DEFAULT_WIDTH = 480;
/** 与 CSS `.rp-panel` 的上限一致：拖到视觉不再变的地方就停，不让用户空拖 */
const MAX_RATIO = 0.42;

function clampWidth(value: number): number {
	const max = Math.round(window.innerWidth * MAX_RATIO);
	return Math.max(MIN_WIDTH, Math.min(max, value));
}

function readInitialWidth(): number {
	const saved = localStorage.getItem(WIDTH_KEY) ?? localStorage.getItem(LEGACY_WIDTH_KEY);
	const parsed = saved ? Number(saved) : Number.NaN;
	return Number.isFinite(parsed) ? clampWidth(parsed) : DEFAULT_WIDTH;
}

/**
 * 右侧栏宽度拖拽（左侧把手，向右拉变宽）：宽度记忆 + 指针捕获 + 取消路径收尾。
 * 取消路径必须覆盖 pointercancel / lostpointercapture / window blur——否则窗口外松手会永久停在拖动态。
 * 宽度只在收尾时落盘一次：拖动期间每帧写 localStorage 是同步 IO，没必要。
 */
export function usePanelResize() {
	const [width, setWidth] = useState(readInitialWidth);
	/** 最新宽度（拖动中每帧更新，收尾时统一落盘） */
	const widthRef = useRef(width);
	const draggingRef = useRef(false);
	const startXRef = useRef(0);
	const startWidthRef = useRef(0);
	const handleRef = useRef<HTMLDivElement | null>(null);
	const pointerIdRef = useRef<number | null>(null);

	const finishResize = useCallback(() => {
		if (!draggingRef.current) return;
		draggingRef.current = false;
		document.body.style.cursor = "";
		localStorage.setItem(WIDTH_KEY, String(widthRef.current));
		const pointerId = pointerIdRef.current;
		pointerIdRef.current = null;
		if (handleRef.current && pointerId !== null && handleRef.current.hasPointerCapture(pointerId)) {
			handleRef.current.releasePointerCapture(pointerId);
		}
	}, []);

	useEffect(() => {
		const onBlurOrHide = () => finishResize();
		window.addEventListener("blur", onBlurOrHide);
		document.addEventListener("visibilitychange", onBlurOrHide);
		return () => {
			window.removeEventListener("blur", onBlurOrHide);
			document.removeEventListener("visibilitychange", onBlurOrHide);
		};
	}, [finishResize]);

	const onPointerDown = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (e.button !== 0) return;
			draggingRef.current = true;
			handleRef.current = e.currentTarget;
			pointerIdRef.current = e.pointerId;
			startXRef.current = e.clientX;
			startWidthRef.current = width;
			e.currentTarget.setPointerCapture(e.pointerId);
			document.body.style.cursor = "col-resize";
			e.preventDefault();
		},
		[width],
	);

	const onPointerMove = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (!draggingRef.current) return;
			if (e.buttons === 0) {
				finishResize();
				return;
			}
			const nextWidth = clampWidth(startWidthRef.current + (startXRef.current - e.clientX));
			widthRef.current = nextWidth;
			setWidth(nextWidth);
		},
		[finishResize],
	);

	return {
		width,
		handleRef,
		handleProps: {
			onPointerDown,
			onPointerMove,
			onPointerUp: finishResize,
			onPointerCancel: finishResize,
			onLostPointerCapture: finishResize,
		},
	};
}
