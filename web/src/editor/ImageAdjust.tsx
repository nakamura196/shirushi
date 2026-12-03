'use client';

/** 明るさ・コントラストのスライダー (C4)。見た目だけを変える — docs/imageAdjust.ts 参照。 */
import { IMAGE_ADJUST_RANGE, isDefaultAdjust, type ImageAdjustSettings } from './imageAdjustSettings';

export interface ImageAdjustLabels {
  brightness: string;
  contrast: string;
  invert: string;
  reset: string;
}

export function ImageAdjust({
  value,
  onChange,
  labels,
}: {
  value: ImageAdjustSettings;
  onChange: (next: ImageAdjustSettings) => void;
  labels: ImageAdjustLabels;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
      <label className="flex items-center gap-1">
        {labels.brightness}
        <input
          type="range"
          min={IMAGE_ADJUST_RANGE.min}
          max={IMAGE_ADJUST_RANGE.max}
          value={value.brightness}
          onChange={(e) => onChange({ ...value, brightness: Number(e.target.value) })}
          className="w-20 align-middle"
          aria-label={labels.brightness}
        />
      </label>
      <label className="flex items-center gap-1">
        {labels.contrast}
        <input
          type="range"
          min={IMAGE_ADJUST_RANGE.min}
          max={IMAGE_ADJUST_RANGE.max}
          value={value.contrast}
          onChange={(e) => onChange({ ...value, contrast: Number(e.target.value) })}
          className="w-20 align-middle"
          aria-label={labels.contrast}
        />
      </label>
      <label className="flex items-center gap-1">
        <input
          type="checkbox"
          checked={value.invert}
          onChange={(e) => onChange({ ...value, invert: e.target.checked })}
        />
        {labels.invert}
      </label>
      {!isDefaultAdjust(value) && (
        <button
          type="button"
          onClick={() => onChange({ brightness: 100, contrast: 100, invert: false })}
          className="rounded-md border border-neutral-300 px-1.5 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          {labels.reset}
        </button>
      )}
    </div>
  );
}
