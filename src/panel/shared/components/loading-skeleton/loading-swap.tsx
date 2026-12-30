import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import { MOTION, reducedMotion } from "../motion/motion-utils.ts";
import { LOADING_SKELETON_CONFIG } from "./loading-skeleton-config.ts";
import {
  SkeletonVisibilityContext,
  useLoadingSkeletonDelay,
} from "./loading-skeleton.tsx";

type LoadingSwapProps = {
  loading: boolean;
  /** False when a containing region already declares this busy state. */
  busy?: boolean;
  /** The feature-shaped placeholder that stays mounted during its fade-out. */
  skeleton: ReactElement;
  children: ReactNode;
  /** Runs after the outgoing skeleton is removed and content has settled. */
  onSettled?: () => void;
  className?: string;
  as?: "div" | "span";
};

/** Cross-fades a feature-shaped placeholder with the content that replaces it. */
export function LoadingSwap({
  loading,
  busy,
  skeleton,
  children,
  onSettled,
  className,
  as: Tag = "div",
}: LoadingSwapProps) {
  const classes = ["loading-swap", className].filter(Boolean).join(" ");

  const { visible, pending } = useSkeletonHandoff(loading);
  const mounted = loading || visible;
  const active = pending && visible;
  const wasMounted = useRef(mounted);

  useLayoutEffect(() => {
    const settled = wasMounted.current && !mounted;
    wasMounted.current = mounted;
    if (settled) onSettled?.();
  }, [mounted, onSettled]);

  return (
    <Tag
      className={classes}
      data-loading={pending}
      data-skeleton-visible={visible}
      aria-busy={(busy ?? pending) || undefined}
    >
      {mounted && (
        <Tag
          className="loading-swap-skeleton"
          aria-hidden={!active || undefined}
          inert={!active || undefined}
        >
          <SkeletonVisibilityContext.Provider
            value={{ visible, loading: active }}
          >
            {skeleton}
          </SkeletonVisibilityContext.Provider>
        </Tag>
      )}
      <Tag
        className="loading-swap-content"
        aria-hidden={pending || undefined}
        inert={pending || undefined}
      >
        {children}
      </Tag>
    </Tag>
  );
}

/** Keep a shown skeleton through its minimum display time and then its fade. */
function useSkeletonHandoff(loading: boolean) {
  const [retained, setRetained] = useState<{ until: number } | "fading">();
  const delayed = useLoadingSkeletonDelay(loading && !retained);
  const visible = delayed || !!retained;

  // A new load during either phase keeps the layer and restarts its minimum.
  useLayoutEffect(() => {
    if (loading && visible) {
      setRetained({
        until: Date.now() + LOADING_SKELETON_CONFIG.minimumVisible,
      });
    }
  }, [loading, visible]);

  useLayoutEffect(() => {
    if (loading || !retained) return;

    if (retained === "fading") {
      const timeout = window.setTimeout(
        () => setRetained(undefined),
        reducedMotion() ? 0 : MOTION.loadingCrossfade,
      );

      return () => window.clearTimeout(timeout);
    }

    const remaining = retained.until - Date.now();

    if (remaining <= 0) {
      setRetained("fading");

      return;
    }

    const timeout = window.setTimeout(() => setRetained("fading"), remaining);

    return () => window.clearTimeout(timeout);
  }, [loading, retained]);

  return { visible, pending: loading || (visible && retained !== "fading") };
}
