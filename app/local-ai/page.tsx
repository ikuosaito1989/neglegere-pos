import type { Metadata } from "next";
import AiChat from "../../components/ai-chat";
export const metadata: Metadata={title:"AIチャット | neglegere ぽす",alternates:{canonical:"/help"},description:"操作案内を端末内で質問できます。"};
export default function LocalAiPage(){return <AiChat initialModel="local"/>;}
