import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare, Send, Trash2, AlertCircle, VolumeX, Volume2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../stores/authStore';
import { failureMessage } from '../lib/humanError';
import {
  GUEST_PRIVACY_NOTICE,
  validateGuestUsername,
  isDuplicateUsernameError,
} from '../lib/guestUsername';
import { GlassCard } from './GlassCard';
import { Badge } from './Badge';
import { Button } from './Button';
import { formatDistanceToNow } from '../utils/time';
import type { CommentWithAuthor } from '../types/database';

const COMMENT_PAGE_SIZE = 50;

interface CommentsSectionProps {
  targetType: 'match' | 'activity';
  targetId: string;
  title?: string;
  compact?: boolean;
  /** Optional pre-fetched comments from a parent batch query (avoids N+1 on feeds). */
  initialComments?: CommentWithAuthor[];
}

export const CommentsSection: React.FC<CommentsSectionProps> = ({
  targetType,
  targetId,
  title = 'Comments',
  compact = false,
  initialComments,
}) => {
  const qc = useQueryClient();
  const { session, profile, player, setProfile } = useAuthStore();
  const [body, setBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [mutingProfileId, setMutingProfileId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [savingUsername, setSavingUsername] = useState(false);
  const [limit, setLimit] = useState(COMMENT_PAGE_SIZE);

  const isGuest = profile?.role === 'guest';
  const isAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';
  const isSuperAdmin = profile?.role === 'super_admin';
  const isMemberOrAdmin = !!session && (isAdmin || (profile?.role === 'player' && !!player));
  const needsGuestUsername = isGuest && !profile?.username;

  const { data: fetchedComments, isLoading } = useQuery<CommentWithAuthor[]>({
    queryKey: ['comments', targetType, targetId, limit],
    queryFn: async () => {
      const { data, error: fetchErr } = await supabase
        .from('comments_with_author')
        .select('*')
        .eq('target_type', targetType)
        .eq('target_id', targetId)
        .order('created_at', { ascending: true })
        .limit(limit);
      if (fetchErr) throw fetchErr;
      return (data ?? []) as CommentWithAuthor[];
    },
    enabled: initialComments === undefined && !!targetId,
  });

  const comments = initialComments ?? fetchedComments ?? [];
  const hasMore = initialComments === undefined && comments.length >= limit;

  const { data: mutedProfileIds = [] } = useQuery<string[]>({
    queryKey: ['comment-mutes'],
    queryFn: async () => {
      const { data, error: muteReadErr } = await supabase
        .from('comment_mutes')
        .select('profile_id');
      if (muteReadErr) return [];
      return (data ?? []).map((row) => row.profile_id);
    },
    enabled: isAdmin,
    staleTime: 30_000,
  });

  const handleSaveGuestUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const problem = validateGuestUsername(newUsername);
    if (problem) {
      setError(problem);
      return;
    }
    const trimmed = newUsername.trim();
    setSavingUsername(true);
    setError('');
    const { data, error: updateErr } = await supabase
      .from('profiles')
      .update({ username: trimmed, display_name: trimmed })
      .eq('id', profile.id)
      .select('*')
      .maybeSingle();
    setSavingUsername(false);
    if (updateErr) {
      setError(
        isDuplicateUsernameError(updateErr)
          ? 'That username is already taken. Try another one.'
          : failureMessage("Couldn't save your username", updateErr.message),
      );
      return;
    }
    if (data) setProfile(data);
    setNewUsername('');
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || !profile || !session) return;
    setPosting(true);
    setError('');

    const fallbackName = isGuest
      ? (profile.username ?? 'Guest')
      : (player?.full_name ?? profile.display_name ?? 'League Member');

    const { error: insertErr } = await supabase.from('comments').insert({
      target_type: targetType,
      target_id: targetId,
      author_profile_id: profile.id,
      author_player_id: player?.id ?? null,
      author_name: fallbackName,
      author_role: profile.role,
      body: trimmed,
    });
    setPosting(false);
    if (insertErr) {
      setError(failureMessage("Couldn't post your comment", insertErr.message));
      return;
    }
    setBody('');
    qc.invalidateQueries({ queryKey: ['comments'] });
  };

  const handleDelete = async (commentId: string) => {
    if (deletingId) return;
    setDeletingId(commentId);
    setError('');
    const { error: delErr } = await supabase
      .from('comments')
      .delete()
      .eq('id', commentId);
    setDeletingId(null);
    if (delErr) {
      setError(failureMessage("Couldn't delete that comment", delErr.message));
      return;
    }
    qc.invalidateQueries({ queryKey: ['comments'] });
  };

  const handleToggleMute = async (authorProfileId: string, currentlyMuted: boolean) => {
    if (!profile || mutingProfileId) return;
    setMutingProfileId(authorProfileId);
    setError('');
    const { error: muteErr } = currentlyMuted
      ? await supabase.from('comment_mutes').delete().eq('profile_id', authorProfileId)
      : await supabase.from('comment_mutes').insert({
          profile_id: authorProfileId,
          muted_by: profile.id,
        });
    setMutingProfileId(null);
    if (muteErr) {
      setError(
        failureMessage(
          currentlyMuted ? "Couldn't unmute that user" : "Couldn't mute that user",
          muteErr.message,
        ),
      );
      return;
    }
    qc.invalidateQueries({ queryKey: ['comment-mutes'] });
    qc.invalidateQueries({ queryKey: ['comments'] });
  };

  const content = (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {!compact && (
        <div className="flex items-center justify-between">
          <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-[#E8E2D6] flex items-center gap-2">
            <MessageSquare size={18} aria-hidden="true" className="text-[#EF4444]" />
            {title}
            {comments.length > 0 && (
              <span className="text-sm font-[Azeret_Mono] text-[#9CA3AF]">
                ({comments.length})
              </span>
            )}
          </h2>
        </div>
      )}

      {/* Existing comments */}
      {isLoading && initialComments === undefined ? (
        <div className="space-y-2">
          <div className="skeleton h-12 rounded-lg" />
          <div className="skeleton h-12 rounded-lg" />
        </div>
      ) : comments.length === 0 ? (
        <p className="text-[#9CA3AF] text-xs font-[Barlow]">
          No comments yet.
        </p>
      ) : (
        <div className="space-y-2.5">
          {comments.map((comment) => {
            const canDelete = Boolean(
              profile && (profile.id === comment.author_profile_id || isAdmin),
            );
            const canMute = Boolean(
              isAdmin &&
              profile &&
              comment.author_profile_id !== profile.id &&
              comment.author_role !== 'super_admin' &&
              (comment.author_role !== 'admin' || isSuperAdmin),
            );
            const isAuthorMuted = mutedProfileIds.includes(comment.author_profile_id);
            const showGuestEmail =
              isMemberOrAdmin &&
              comment.author_role === 'guest' &&
              Boolean(comment.guest_email);

            return (
              <div
                key={comment.id}
                className="rounded-xl bg-[#1A1A1A]/80 border border-white/5 px-3.5 py-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      {comment.author_player_id ? (
                        <Link
                          to={`/player/${comment.author_player_id}`}
                          className="font-[Barlow] font-semibold text-xs text-[#E8E2D6] hover:text-[#EF4444] transition-colors"
                        >
                          {comment.author_name}
                        </Link>
                      ) : (
                        <span className="font-[Barlow] font-semibold text-xs text-[#E8E2D6]">
                          {comment.author_role === 'guest'
                            ? `@${comment.author_name}`
                            : comment.author_name}
                        </span>
                      )}

                      {comment.author_role === 'guest' && (
                        <Badge variant="default" className="text-[10px] py-0 px-1.5">
                          Guest
                        </Badge>
                      )}
                      {(comment.author_role === 'admin' || comment.author_role === 'super_admin') && (
                        <Badge variant="info" className="text-[10px] py-0 px-1.5">
                          Admin
                        </Badge>
                      )}
                      {isAdmin && isAuthorMuted && (
                        <Badge variant="pending" className="text-[10px] py-0 px-1.5">
                          Muted
                        </Badge>
                      )}
                      <span className="text-[#9CA3AF] text-[11px] font-[Barlow]">
                        {formatDistanceToNow(comment.created_at)}
                      </span>
                    </div>

                    {showGuestEmail && (
                      <div className="text-[11px] font-[Azeret_Mono] text-[#9CA3AF] mt-0.5 break-all">
                        {comment.guest_email}
                      </div>
                    )}

                    <p className="text-sm font-[Barlow] text-[#E8E2D6] mt-1 whitespace-pre-wrap break-words leading-snug">
                      {comment.body}
                    </p>
                  </div>

                  {(canMute || canDelete) && (
                    <div className="flex items-center gap-0.5 shrink-0 -mr-1.5 -mt-1">
                      {canMute && (
                        <button
                          type="button"
                          aria-label={
                            isAuthorMuted
                              ? `Unmute ${comment.author_name} from commenting`
                              : `Mute ${comment.author_name} from commenting`
                          }
                          title={isAuthorMuted ? 'Unmute commenter' : 'Mute commenter'}
                          disabled={mutingProfileId === comment.author_profile_id}
                          onClick={() => handleToggleMute(comment.author_profile_id, isAuthorMuted)}
                          className={[
                            'p-2 rounded-lg transition-colors disabled:opacity-40',
                            isAuthorMuted
                              ? 'text-[#F59E0B] hover:bg-[#F59E0B]/10'
                              : 'text-[#9CA3AF] hover:text-[#F59E0B] hover:bg-[#F59E0B]/10',
                          ].join(' ')}
                        >
                          {isAuthorMuted
                            ? <Volume2 size={14} aria-hidden="true" />
                            : <VolumeX size={14} aria-hidden="true" />}
                        </button>
                      )}

                      {canDelete && (
                        <button
                          type="button"
                          aria-label={`Delete comment by ${comment.author_name}`}
                          disabled={deletingId === comment.id}
                          onClick={() => handleDelete(comment.id)}
                          className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors disabled:opacity-40"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {hasMore && (
            <button
              type="button"
              onClick={() => setLimit((prev) => prev + COMMENT_PAGE_SIZE)}
              className="w-full text-center text-[#EF4444] text-xs font-[Barlow] font-medium py-2.5 border border-[#C62828]/30 rounded-xl active:bg-[#C62828]/10 transition-colors"
            >
              Load more comments
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-[#EF4444] text-xs font-[Barlow]">
          <AlertCircle size={13} aria-hidden="true" className="shrink-0" /> {error}
        </p>
      )}

      {/* Composer */}
      {!session ? (
        <div className="flex items-center justify-between gap-3 pt-1 border-t border-white/5">
          <span className="text-xs font-[Barlow] text-[#9CA3AF]">
            Sign in as a League Member or Guest to comment.
          </span>
          <Link
            to="/login"
            className="shrink-0 text-xs font-[Barlow] font-semibold text-[#EF4444] hover:underline py-1.5 px-2"
          >
            Sign In →
          </Link>
        </div>
      ) : needsGuestUsername ? (
        <form onSubmit={handleSaveGuestUsername} className="space-y-2 pt-2 border-t border-white/5">
          <p className="text-xs font-[Barlow] text-[#9CA3AF] leading-relaxed">
            Pick a public username before commenting. {GUEST_PRIVACY_NOTICE}
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Guest username"
              maxLength={24}
              value={newUsername}
              onChange={(e) => { setNewUsername(e.target.value); setError(''); }}
              placeholder="Choose guest username…"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm placeholder-[#6B7280] focus:outline-none focus:border-[#C62828]"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={savingUsername}
              disabled={newUsername.trim().length < 2}
            >
              Save
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={handlePost} className="space-y-2 pt-1 border-t border-white/5">
          <div className="flex items-end gap-2">
            <textarea
              aria-label={targetType === 'match' ? 'Add a match comment' : 'Add an activity comment'}
              rows={compact ? 1 : 2}
              maxLength={500}
              value={body}
              onChange={(e) => { setBody(e.target.value); setError(''); }}
              placeholder="Add a comment…"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm placeholder-[#6B7280] focus:outline-none focus:border-[#C62828] resize-none"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={posting}
              disabled={!body.trim()}
              aria-label="Post comment"
            >
              <Send size={14} aria-hidden="true" />
              Post
            </Button>
          </div>
          {body.length >= 400 && (
            <div className="text-right text-[11px] font-[Azeret_Mono] text-[#9CA3AF]">
              {body.length}/500
            </div>
          )}
        </form>
      )}
    </div>
  );

  if (compact) {
    return <div className="mt-2.5 pt-2.5 border-t border-white/5">{content}</div>;
  }

  return <GlassCard className="p-4 mt-5">{content}</GlassCard>;
};
