import { RotateCcw, Save } from "lucide-react";
import type { ResponsiveDevice } from "../../lib/responsive";

type ResponsiveDeviceBarProps = {
  devices: ResponsiveDevice[];
  activeIds: string[];
  differsFromDefault: boolean;
  savedDefaultMsg: boolean;
  onToggleDevice: (id: string) => void;
  onSaveAsDefault: () => void;
  onResetDefaults: () => void;
};

export function ResponsiveDeviceBar({
  devices,
  activeIds,
  differsFromDefault,
  savedDefaultMsg,
  onToggleDevice,
  onSaveAsDefault,
  onResetDefaults,
}: ResponsiveDeviceBarProps) {
  return (
    <div className="responsive-device-bar" aria-label="このワークスペースの表示端末">
      <span className="responsive-device-label">表示端末</span>
      <div className="responsive-device-chips" role="group" aria-label="端末を選択">
        {devices.map((device) => {
          const on = activeIds.includes(device.id);
          return (
            <button
              key={device.id}
              type="button"
              className={"responsive-device-chip" + (on ? " on" : "")}
              aria-pressed={on}
              data-device-chip={device.id}
              onClick={() => onToggleDevice(device.id)}
            >
              <strong>{device.name}</strong>
              <span>
                {device.size.width}×{device.size.height}
              </span>
            </button>
          );
        })}
      </div>
      <div className="responsive-device-actions">
        {differsFromDefault && (
          <>
            <button
              type="button"
              className="responsive-device-action"
              title="この選択を他のワークスペースの初期表示にも使う"
              onClick={onSaveAsDefault}
            >
              <Save size={12} />
              標準として保存
            </button>
            <button
              type="button"
              className="responsive-device-action"
              title="標準の端末セットに戻す"
              onClick={onResetDefaults}
            >
              <RotateCcw size={12} />
              標準に戻す
            </button>
          </>
        )}
        {savedDefaultMsg && !differsFromDefault && (
          <span className="responsive-saved-msg" role="status">
            標準に保存しました
          </span>
        )}
      </div>
    </div>
  );
}
