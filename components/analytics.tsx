"use client";
import {useEffect} from "react";
import {usePathname} from "next/navigation";
import {analyticsSurface} from "../lib/analytics";

export function AnalyticsRuntime(){
  const path=usePathname();
  useEffect(()=>{void analyticsSurface(path);},[path]);
  return null;
}
