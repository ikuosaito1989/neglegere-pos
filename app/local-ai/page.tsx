import type { Metadata } from "next";
import { Manual } from "../manual/manual";
import "../manual/manual.css";
export const metadata: Metadata={title:"端末内AI | neglegere ぽす",alternates:{canonical:"/local-ai"},description:"操作案内を端末内で検索します。"};
export default function LocalAiPage(){return <Manual localAiOnly/>;}
