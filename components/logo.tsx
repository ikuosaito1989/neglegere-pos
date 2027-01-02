import {SkeletonImage} from "./skeleton";
import { useId } from "react";

export function Logo({immediate=false,...props}: { width: number; height: number; alt: string; immediate?:boolean }) {
  const id = useId();
  const Image=immediate?"img":SkeletonImage;
  return (
    <>
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        style={{ position: "absolute" }}
      >
        <defs>
          <filter id={id} colorInterpolationFilters="sRGB">
            {/* 紙の白を透明にし、茶色の線と白の中間色を半透明にする */}
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 0.35
                      0 0 0 0 0.235
                      0 0 0 0 0.15
                      0 0 -1.18 1.18 0"
            />
          </filter>
        </defs>
      </svg>
      <Image
        {...props}
        alt={props.alt}
        src="/pos-logo.webp"
        className="pos-logo"
        loading={immediate?"eager":undefined}
        fetchPriority={immediate?"high":undefined}
        style={{ filter: `url(#${id}) var(--logo-tone, brightness(1))` }}
      />
    </>
  );
}
