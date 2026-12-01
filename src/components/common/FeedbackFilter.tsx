import { ListFilter } from "lucide-react";
import { feedbackViews, type FeedbackView } from "../../lib/model";

export function FeedbackFilter({
  value,
  onChange,
}: {
  value: FeedbackView;
  onChange: (v: FeedbackView) => void;
}) {
  return (
    <label className="feedback-view">
      <ListFilter size={14} aria-hidden="true" />
      <select
        aria-label="フィードバックの表示"
        value={value}
        onChange={(e) => onChange(e.target.value as FeedbackView)}
      >
        {Object.entries(feedbackViews).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
