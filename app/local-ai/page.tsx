import type { Metadata } from "next";
import { LocalRuriChat } from "../../components/local-ruri-chat";
import "../help/help.css";
import "./local-ai.css";
export const metadata: Metadata={title:"端末内AI | neglegere ぽす",alternates:{canonical:"/local-ai"},description:"操作案内を端末内で質問できます。"};
export default function LocalAiPage(){return <LocalRuriChat/>;}
