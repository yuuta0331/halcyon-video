// Room lighting for the cheap (Quest) graph, which has no shadow maps and no
// baked room environment.
//
// The desktop rig relies on both: a 3.4+ sun that walls and roof are supposed
// to block, twelve shadow-casting ceiling spots, and an environment captured
// inside the store. Without them the sun shone straight through the building
// (lit and unlit faces with no visible reason, which read as nonsensical
// shadows), everything clipped to white, and every pixel still paid for all
// fifteen lights. The interior is instead carried by one hemisphere light plus
// the neutral environment, and the sun is only a hint of direction.

export interface LeanRoomLight {
  sunIntensity: number;
  hemisphereSky: string;
  hemisphereGround: string;
  hemisphereIntensity: number;
  envIntensity: number;
}

export function leanRoomLight(mode: 'day' | 'night' | 'sunset' | string): LeanRoomLight {
  const night = mode === 'night';
  return {
    // Slightly warm floor bounce: ceilings take the ground colour.
    hemisphereSky: '#f4f6ff',
    hemisphereGround: '#c9c4bd',
    hemisphereIntensity: night ? 0.95 : 1.05,
    sunIntensity: night ? 0 : 0.5,
    envIntensity: 0.42,
  };
}
