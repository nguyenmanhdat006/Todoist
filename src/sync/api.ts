import type { TtDraft, TtEntry } from '../timetable/model';
import { trackStart } from './activity';
/** Gọi API (/api/*). Lỗi được chuẩn hoá thành ApiError để màn hình hiển thị đúng thông báo. */
import type { ExportColumn, ExportFile, ExportTask } from '../data/exchange';

export type Role = 'admin' | 'user';

export interface ApiUser {
  id: string;
  email: string;
  name: string;
  /** Số phiên bản ảnh đại diện; thiếu hoặc null = chưa có ảnh */
  avatarV?: number | null;
}

/** Người đang đăng nhập; role (admin / user) thiếu khi dùng bản offline */
export interface AccountUser extends ApiUser {
  role?: Role;
}

export interface AdminUser extends AccountUser {
  role: Role;
  disabled: boolean;
  createdAt: string;
}

export interface FriendLists {
  friends: ApiUser[];
  incoming: ApiUser[];
  outgoing: ApiUser[];
}

export interface BoardInfo {
  id: string;
  name: string;
  position: number;
}

export interface ProjectInfo {
  id: string;
  name: string;
  ownerId: string;
  role: 'host' | 'member';
  /** Mã dự án dùng làm tiền tố mã ticket (ví dụ STU-12) */
  key: string;
  /** personal = dự án riêng (chỉ mình), team = dự án nhóm */
  kind: 'personal' | 'team';
  memberCount?: number;
  boards: BoardInfo[];
}

/** Một bảng cùng cột và việc, dùng cho trang Danh sách / Lịch gộp nhiều bảng */
export interface OverviewBoard {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  projectKey: string;
  kind: 'personal' | 'team';
  columns: ExportColumn[];
  tasks: ExportTask[];
}

export interface ServerNotice {
  id: string;
  type: 'project_added' | 'team_added' | 'friend_request' | 'friend_accepted' | 'friend_declined' | string;
  data: { projectId?: string; projectName?: string; teamId?: string; teamName?: string; by?: string; userId?: string; name?: string; email?: string };
  createdAt: string;
  read: boolean;
}

export interface ActivityEvent {
  id: string;
  actorId: string | null;
  type: 'created' | 'status' | 'priority' | 'title' | 'description' | 'due' | 'time' | 'assignee' | 'labels' | 'progress';
  data: { from?: string | null; to?: string | null };
  createdAt: string;
}

export interface ActivityComment {
  id: string;
  authorId: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
}

export interface TaskActivity {
  events: ActivityEvent[];
  comments: ActivityComment[];
  users: ApiUser[];
}

export interface ProjectLink {
  id: string;
  kind: 'doc' | 'report';
  title: string;
  url: string;
  createdBy: string | null;
  createdAt: string;
}

export interface BackupRow {
  boardId: string;
  name: string;
  fileName: string;
  hasBackup: boolean;
  updatedAt: string | null;
  taskCount: number | null;
  sizeBytes: number | null;
  revision: number | null;
  reason: 'auto' | 'close' | 'manual' | null;
  flagged: boolean | null;
  flaggedTasks: number | null;
}

export interface Member extends ApiUser {
  role: 'host' | 'member';
}

/** Nhóm: nhiều người, gắn vào dự án thay vì thêm từng người */
export interface TeamInfo {
  id: string;
  name: string;
  ownerId: string;
  role: 'owner' | 'member';
  members: (ApiUser & { role: 'owner' | 'member' })[];
  /** Các dự án (mà bạn nhìn thấy) đang dùng nhóm */
  projects: { id: string; name: string }[];
}

export interface ProjectTeam {
  id: string;
  name: string;
  memberCount: number;
}

export class ApiError extends Error {
  constructor(
    /** 0 = không kết nối được máy chủ */
    public status: number,
    public code: string,
    public data: Record<string, unknown> = {},
  ) {
    super(code);
  }
  get offline() {
    return this.status === 0;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const finish = trackStart();
  try {
    return await request<T>(method, path, body);
  } finally {
    finish();
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      // Không dùng bản lưu tạm của trình duyệt: số revision cũ sẽ làm mọi lần lưu bị báo xung đột
      cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    // Không phải JSON: thường là máy chủ chưa chạy / proxy lỗi
    if (!res.ok) throw new ApiError(res.status >= 500 ? 0 : res.status, res.status >= 500 ? 'network' : 'bad_response');
  }
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : 'server_error', data);
  return data as T;
}

export const api = {
  me: () => call<{ user: AccountUser }>('GET', '/api/auth/me'),
  login: (email: string, password: string) => call<{ user: AccountUser }>('POST', '/api/auth/login', { email, password }),
  register: (email: string, password: string, name: string) =>
    call<{ user: AccountUser }>('POST', '/api/auth/register', { email, password, name }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout', {}),
  forgotPassword: (email: string, lang: string) => call<{ ok: true }>('POST', '/api/auth/forgot', { email, lang }),
  resetCheck: (token: string) => call<{ ok: true; email: string }>('POST', '/api/auth/reset/check', { token }),
  resetPassword: (token: string, password: string) => call<{ ok: true }>('POST', '/api/auth/reset', { token, password }),
  updateProfile: (name: string) => call<{ user: AccountUser }>('PATCH', '/api/me', { name }),
  setAvatar: (image: string) => call<{ user: AccountUser }>('PUT', '/api/me/avatar', { image }),
  removeAvatar: () => call<{ user: AccountUser }>('DELETE', '/api/me/avatar'),
  changePassword: (current: string, password: string) => call<{ ok: true }>('POST', '/api/me/password', { current, password }),
  adminUsers: () => call<{ users: AdminUser[] }>('GET', '/api/admin/users'),
  adminUpdateUser: (id: string, patch: { role?: Role; disabled?: boolean }) =>
    call<{ user: AdminUser }>('PATCH', `/api/admin/users/${id}`, patch),
  /** board = id bảng trong dự án; null = bảng cá nhân */
  getBoard: (board: string | null) =>
    call<{ revision: number; file: ExportFile | null }>('GET', board ? `/api/board?board=${encodeURIComponent(board)}` : '/api/board'),
  putBoard: (baseRevision: number, file: ExportFile, board: string | null) =>
    call<{ revision: number; warnings: number; assigned?: Record<string, { number: number | null; creatorId: string | null }> }>('PUT', '/api/board', { baseRevision, file, ...(board ? { board } : {}) }),

  // bạn bè
  friends: () => call<FriendLists>('GET', '/api/friends'),
  requestFriend: (email: string) => call<{ user: ApiUser; status: 'pending' | 'accepted' }>('POST', '/api/friends/request', { email }),
  acceptFriend: (id: string) => call<FriendLists>('POST', `/api/friends/${id}/accept`),
  removeFriend: (id: string) => call<FriendLists>('DELETE', `/api/friends/${id}`),

  // dự án
  projects: () => call<{ projects: ProjectInfo[] }>('GET', '/api/projects'),
  createProject: (name: string, kind: 'personal' | 'team') => call<{ project: ProjectInfo }>('POST', '/api/projects', { name, kind }),
  createBoard: (projectId: string, name: string) => call<{ board: BoardInfo }>('POST', `/api/projects/${projectId}/boards`, { name }),
  renameBoard: (id: string, name: string) => call<{ board: BoardInfo }>('PATCH', `/api/boards/${id}`, { name }),
  deleteBoard: (id: string) => call<{ ok: true }>('DELETE', `/api/boards/${id}`),
  taskActivity: (taskId: string, board: string | null) =>
    call<TaskActivity>('GET', `/api/tasks/${encodeURIComponent(taskId)}/activity${board ? `?board=${encodeURIComponent(board)}` : ''}`),
  addComment: (taskId: string, board: string | null, body: string) =>
    call<{ comment: ActivityComment }>('POST', `/api/tasks/${encodeURIComponent(taskId)}/comments${board ? `?board=${encodeURIComponent(board)}` : ''}`, { body }),
  editComment: (id: string, board: string | null, body: string) =>
    call<{ comment: ActivityComment }>('PATCH', `/api/comments/${encodeURIComponent(id)}${board ? `?board=${encodeURIComponent(board)}` : ''}`, { body }),
  deleteComment: (id: string, board: string | null) =>
    call<{ ok: true }>('DELETE', `/api/comments/${encodeURIComponent(id)}${board ? `?board=${encodeURIComponent(board)}` : ''}`),
  overview: () => call<{ boards: OverviewBoard[]; users: ApiUser[] }>('GET', '/api/overview'),
  notifications: () => call<{ items: ServerNotice[] }>('GET', '/api/notifications'),
  readNotifications: (ids?: string[]) => call<{ items: ServerNotice[] }>('POST', '/api/notifications/read', ids ? { ids } : {}),
  project: (id: string) => call<{ project: ProjectInfo; members: Member[]; teams: ProjectTeam[] }>('GET', `/api/projects/${id}`),
  renameProject: (id: string, name: string, key?: string) =>
    call<{ project: { id: string; name: string; key: string } }>('PATCH', `/api/projects/${id}`, key ? { name, key } : { name }),
  deleteProject: (id: string) => call<{ ok: true }>('DELETE', `/api/projects/${id}`),
  teams: () => call<{ teams: TeamInfo[] }>('GET', '/api/teams'),
  createTeam: (name: string) => call<{ id: string; teams: TeamInfo[] }>('POST', '/api/teams', { name }),
  renameTeam: (id: string, name: string) => call<{ teams: TeamInfo[] }>('PATCH', `/api/teams/${id}`, { name }),
  deleteTeam: (id: string) => call<{ teams: TeamInfo[] }>('DELETE', `/api/teams/${id}`),
  addTeamMember: (id: string, userId: string) => call<{ teams: TeamInfo[] }>('POST', `/api/teams/${id}/members`, { userId }),
  removeTeamMember: (id: string, userId: string) => call<{ teams: TeamInfo[] }>('DELETE', `/api/teams/${id}/members/${userId}`),
  attachTeam: (projectId: string, teamId: string) =>
    call<{ project: ProjectInfo; members: Member[]; teams: ProjectTeam[] }>('POST', `/api/projects/${projectId}/teams`, { teamId }),
  detachTeam: (projectId: string, teamId: string) =>
    call<{ project: ProjectInfo; members: Member[]; teams: ProjectTeam[] }>('DELETE', `/api/projects/${projectId}/teams/${teamId}`),
  leaveProject: (id: string) => call<{ ok: true }>('POST', `/api/projects/${id}/leave`),
  timetable: () => call<{ entries: TtEntry[] }>('GET', '/api/timetable'),
  addTimetable: (e: TtDraft) => call<{ entries: TtEntry[] }>('POST', '/api/timetable', e),
  updateTimetable: (id: string, e: TtDraft) => call<{ entries: TtEntry[] }>('PATCH', `/api/timetable/${id}`, e),
  deleteTimetable: (id: string) => call<{ entries: TtEntry[] }>('DELETE', `/api/timetable/${id}`),
  importTimetable: (entries: TtDraft[]) => call<{ entries: TtEntry[] }>('POST', '/api/timetable/import', { entries }),
  projectLinks: (id: string) => call<{ links: ProjectLink[] }>('GET', `/api/projects/${id}/links`),
  addLink: (id: string, kind: 'doc' | 'report', url: string, title: string) =>
    call<{ link: ProjectLink }>('POST', `/api/projects/${id}/links`, { kind, url, title }),
  updateLink: (id: string, linkId: string, url: string, title: string) =>
    call<{ link: ProjectLink }>('PATCH', `/api/projects/${id}/links/${linkId}`, { url, title }),
  deleteLink: (id: string, linkId: string) => call<{ ok: true }>('DELETE', `/api/projects/${id}/links/${linkId}`),
  projectBackups: (id: string) => call<{ backups: BackupRow[] }>('GET', `/api/projects/${id}/backups`),
  backupNow: (board: string | null, reason: 'auto' | 'close' | 'manual', force = false) =>
    call<{ status: 'unchanged' | 'saved' | 'flagged' | 'empty' }>('POST', '/api/backup', { ...(board ? { board } : {}), reason, ...(force ? { force: true } : {}) }),
  backupFile: (board: string | null) => call<unknown>('GET', `/api/backup/file${board ? `?board=${encodeURIComponent(board)}` : ''}`),
  backupDownloadUrl: (board: string | null) => `/api/backup/file?${board ? `board=${encodeURIComponent(board)}&` : ''}download=1`,
};
