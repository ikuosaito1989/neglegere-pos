"use client";
import { type QueryPresentation, presentStoredQueryAnswer } from "../lib/query-presentation";

// Render the original validated values as React text, not HTML/Markdown.
// Old history, manual replies, and unrecognized query text remain readable.
export function ChatAnswer({ answer, presentation, privateResult }: {
  answer: string;
  presentation?: QueryPresentation;
  privateResult?: boolean;
}) {
  const report = privateResult ? presentation ?? presentStoredQueryAnswer(answer) : undefined;
  if (!report) return <div className="chat-answer-text">{answer}</div>;
  return <div className="chat-answer">
    <p className="chat-answer-lead">{report.lead}</p>
    {report.rows.length > 0 && <ul className="chat-answer-rows">
      {report.rows.map((row, i) => <li key={i}>{row}</li>)}
    </ul>}
    {report.notes.map((note, i) => <p className="chat-answer-note" key={i}>{note}</p>)}
    <details className="chat-answer-details">
      <summary>集計条件を見る</summary>
      <p>{report.details}</p>
    </details>
  </div>;
}
