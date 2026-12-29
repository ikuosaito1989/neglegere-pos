"use client";
import { ErrorRecovery } from "../components/error-recovery";

export default function PageError({error,reset}:{error:Error;reset:()=>void}) {
  return <ErrorRecovery error={error} reset={reset}/>;
}
