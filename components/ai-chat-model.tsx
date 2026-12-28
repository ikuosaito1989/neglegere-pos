"use client";
import { ChevronDown } from "lucide-react";

export type ChatModel = "luna" | "local";
export type ModelProps = {
  active?: boolean;
  onClose?: () => void;
  onModel: (model: ChatModel, history?: boolean) => void;
  openHistory?: boolean;
  consumeHistory?: () => void;
};
export function ChatModelPicker({model,disabled,change}:{model:ChatModel;disabled?:boolean;change:(model:ChatModel)=>void}) {
  return <div className="chat-model-picker">
    <span className="sr-only">AIチャット</span>
    <label><select aria-label="チャットのモデル" title="モデルを変更すると新しいチャットが始まります" value={model} disabled={disabled} onChange={e=>change(e.target.value as ChatModel)}>
      <option value="luna">クラウドAI</option>
      <option value="local">オフラインAI</option>
    </select><ChevronDown size={15} aria-hidden="true"/></label>
  </div>;
}
