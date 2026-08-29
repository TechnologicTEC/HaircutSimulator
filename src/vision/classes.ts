/**
 * Class indices emitted by MediaPipe `selfie_multiclass_256x256`.
 *
 * Face-skin is not incidental — it is the illuminant reference for all colour
 * measurement (D6). It comes free from the same inference pass, so nothing
 * downstream should ever sample skin from anywhere else.
 */
export const SelfieClass = {
  Background: 0,
  Hair: 1,
  BodySkin: 2,
  FaceSkin: 3,
  Clothes: 4,
  Other: 5,
} as const;

export type SelfieClass = (typeof SelfieClass)[keyof typeof SelfieClass];
