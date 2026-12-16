import Svg, { Defs, LinearGradient, Stop, G, Path } from "react-native-svg";

/** Same stamped "RIG" mark as apps/web Wordmark (desktop sidebar / empty state). */
export function Wordmark({
  width = 96,
  height = 36,
  color = "#fafafa",
}: {
  width?: number;
  height?: number;
  color?: string;
}) {
  return (
    <Svg
      width={width}
      height={height}
      viewBox="0 0 1116 424"
      accessibilityRole="image"
      accessibilityLabel="Rig"
    >
      <Defs>
        <LinearGradient id="rigMark" x1="982" y1="-904" x2="134" y2="1328" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#0071e3" />
          <Stop offset="0.5" stopColor="#0071e3" />
          <Stop offset="0.5" stopColor={color} />
          <Stop offset="1" stopColor={color} />
        </LinearGradient>
      </Defs>
      <G fill="url(#rigMark)" fillRule="evenodd">
        <Path d="M0 0H424V424H0Z M156 84H280V172H156Z M156 424V290L290 424Z M424 220L340 290L424 360Z" />
        <Path d="M480 0H636V424H480Z" />
        <Path d="M692 0H1116V110H832V314H1006V212H1116V424H692Z" />
      </G>
    </Svg>
  );
}
