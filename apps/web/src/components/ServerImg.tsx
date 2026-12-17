import type { ImgHTMLAttributes } from "react";
import { useServerSrc } from "../lib/media-src";

/** An <img> for something the Mac serves; works through the relay too (see useServerSrc). */
export function ServerImg({
  src,
  alt,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const url = useServerSrc(src);
  return <img src={url} alt={alt} {...rest} />;
}
