"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Comment, Submission } from "@hackpulse/shared";
import { api, ApiError } from "../../../lib/api";
import { useAuth } from "../../../lib/auth-context";

export default function SubmissionDetailPage() {
  const { submissionId } = useParams<{ submissionId: string }>();
  const { user } = useAuth();
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);

  const loadComments = () =>
    api
      .get<Comment[]>(`/submissions/${submissionId}/comments`)
      .then(setComments)
      .catch(() => {});

  useEffect(() => {
    api
      .get<Submission>(`/submissions/${submissionId}`)
      .then(setSubmission)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load submission"));
    loadComments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submissionId]);

  async function postComment(e: React.FormEvent) {
    e.preventDefault();
    setCommentError(null);
    try {
      await api.post(`/submissions/${submissionId}/comments`, { body });
      setBody("");
      loadComments();
    } catch (err) {
      setCommentError(err instanceof ApiError ? err.message : "Failed to post comment");
    }
  }

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!submission) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold text-gray-900">{submission.name}</h1>
      <p className="mt-1 text-sm text-gray-500">{submission.tagline}</p>
      <p className="mt-4 whitespace-pre-wrap text-sm text-gray-700">{submission.description}</p>

      <div className="mt-3 flex flex-wrap gap-1">
        {submission.techTags.map((t) => (
          <span key={t} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
            {t}
          </span>
        ))}
      </div>

      <div className="mt-3 flex gap-4 text-sm">
        {submission.repoUrl && (
          <a href={submission.repoUrl} className="text-accent hover:underline" target="_blank" rel="noreferrer">
            Repository
          </a>
        )}
        {submission.liveUrl && (
          <a href={submission.liveUrl} className="text-accent hover:underline" target="_blank" rel="noreferrer">
            Live demo
          </a>
        )}
      </div>

      <h2 className="mt-10 text-lg font-semibold text-gray-900">Comments</h2>
      <div data-testid="comment-list" className="mt-3 space-y-3">
        {comments.length === 0 && <p className="text-sm text-gray-500">No comments yet.</p>}
        {comments.map((c) => (
          <div key={c.id} data-testid="comment-item" className="rounded-md border border-gray-200 bg-white p-3 text-sm">
            <div className="font-medium text-gray-800">{c.authorLabel}</div>
            <div className="mt-1 text-gray-600">{c.body}</div>
          </div>
        ))}
      </div>

      {user ? (
        <form onSubmit={postComment} className="mt-4 space-y-2">
          <textarea
            required
            rows={2}
            data-testid="comment-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Leave a comment…"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
          {commentError && <p data-testid="comment-error" className="text-sm text-red-600">{commentError}</p>}
          <button type="submit" data-testid="comment-submit" className="rounded-md bg-accent px-4 py-2 text-sm text-white hover:bg-accent-dark">
            Post comment
          </button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-gray-500">Sign in to leave a comment.</p>
      )}
    </div>
  );
}
