/** A concrete map platform can be added immediately; a grouped stop needs a choice. */
export function selectPlatformOrOpenPicker(
  platform: number | undefined,
  add: (platform: number) => void,
  openPicker: () => void,
) {
  if (platform !== undefined) add(platform)
  else openPicker()
}
