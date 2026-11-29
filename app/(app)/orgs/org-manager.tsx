"use client";

import { apiFetch } from "@/lib/client/api";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  Shield,
  Users,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Permissions = {
  canUpload: boolean;
  canRenameAsset: boolean;
  canDeleteOwnAsset: boolean;
  canCreateChildOrg: boolean;
  canCreateUser: boolean;
  canResetSubPassword: boolean;
  maxChildOrgs: number;
  maxUsers: number;
};

type Org = {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  depth: number;
  status: "active" | "disabled";
  userCount: number;
  storageQuota: number | null;
};

type UserRow = {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  status: "active" | "disabled";
  permissions: Permissions;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  orgId: string;
  orgName: string;
};

type Credentials = { title: string; username: string; password: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  const json = await res.json();
  if (!res.ok || json.code !== 0) throw new Error(json.message || "请求失败");
  return json.data as T;
}

function PermissionFields({
  value,
  onChange,
}: {
  value: Permissions;
  onChange: (next: Permissions) => void;
}) {
  const bools: { key: keyof Permissions; label: string }[] = [
    { key: "canUpload", label: "允许上传" },
    { key: "canRenameAsset", label: "允许编辑资产信息" },
    { key: "canDeleteOwnAsset", label: "允许删除自己的资产" },
    { key: "canCreateChildOrg", label: "允许创建下属组织" },
    { key: "canCreateUser", label: "允许创建/管理用户" },
    { key: "canResetSubPassword", label: "允许重置下属密码" },
  ];
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {bools.map((item) => (
          <label key={item.key} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input"
              checked={Boolean(value[item.key])}
              onChange={(e) => onChange({ ...value, [item.key]: e.target.checked })}
            />
            {item.label}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">可创建下属组织数上限</Label>
          <Input
            type="number"
            min={0}
            value={value.maxChildOrgs}
            onChange={(e) =>
              onChange({ ...value, maxChildOrgs: Number(e.target.value) || 0 })
            }
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">可创建用户数上限</Label>
          <Input
            type="number"
            min={0}
            value={value.maxUsers}
            onChange={(e) =>
              onChange({ ...value, maxUsers: Number(e.target.value) || 0 })
            }
          />
        </div>
      </div>
    </div>
  );
}

const DEFAULT_NEW_PERMISSIONS: Permissions = {
  canUpload: true,
  canRenameAsset: true,
  canDeleteOwnAsset: true,
  canCreateChildOrg: false,
  canCreateUser: false,
  canResetSubPassword: false,
  maxChildOrgs: 0,
  maxUsers: 1,
};

export function OrgManager({
  isAdmin,
  myUserId,
  myOrgId,
  myOrgName,
  myOrgPath,
  permissions,
}: {
  isAdmin: boolean;
  myUserId: string;
  myOrgId: string;
  myOrgName: string;
  myOrgPath: string;
  permissions: Permissions;
}) {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [keyword, setKeyword] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [orgDialog, setOrgDialog] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [renameOrg, setRenameOrg] = useState<Org | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [editUser, setEditUser] = useState<UserRow | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [userDialog, setUserDialog] = useState(false);
  const [newUser, setNewUser] = useState({
    orgId: myOrgId,
    username: "",
    displayName: "",
    password: "",
  });
  const [newUserPerms, setNewUserPerms] = useState<Permissions>(
    DEFAULT_NEW_PERMISSIONS,
  );
  const [permUser, setPermUser] = useState<UserRow | null>(null);
  const [permDraft, setPermDraft] = useState<Permissions>(DEFAULT_NEW_PERMISSIONS);
  const [resetUser, setResetUser] = useState<UserRow | null>(null);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const loadOrgs = useCallback(async () => {
    const data = await api<{ items: Org[] }>("/api/orgs");
    setOrgs(data.items);
  }, []);

  const loadUsers = useCallback(async () => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    if (selectedOrgId) params.set("orgId", selectedOrgId);
    if (keyword) params.set("keyword", keyword);
    const data = await api<{ items: UserRow[]; total: number }>(
      `/api/users?${params.toString()}`,
    );
    setUsers(data.items);
    setTotal(data.total);
  }, [page, selectedOrgId, keyword]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    Promise.all([loadOrgs(), loadUsers()])
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [loadOrgs, loadUsers]);

  const selectedOrg = useMemo(
    () => orgs.find((o) => o.id === selectedOrgId) ?? null,
    [orgs, selectedOrgId],
  );

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  async function refreshAll() {
    await Promise.all([loadOrgs(), loadUsers()]);
  }

  async function submitOrg() {
    setBusy(true);
    setDialogError(null);
    try {
      await api("/api/orgs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: orgName.trim(),
          parentId: selectedOrgId ?? undefined,
        }),
      });
      setOrgDialog(false);
      setOrgName("");
      await refreshAll();
    } catch (e) {
      setDialogError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitRename() {
    if (!renameOrg) return;
    setBusy(true);
    setDialogError(null);
    try {
      await api(`/api/orgs/${renameOrg.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: renameValue.trim() }),
      });
      setRenameOrg(null);
      await refreshAll();
    } catch (e) {
      setDialogError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitUser() {
    setBusy(true);
    setDialogError(null);
    try {
      const data = await api<{
        username: string;
        initialPassword: string;
      }>("/api/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orgId: newUser.orgId,
          username: newUser.username.trim(),
          displayName: newUser.displayName.trim(),
          password: newUser.password || undefined,
          permissions: newUserPerms,
        }),
      });
      setUserDialog(false);
      setNewUser({ orgId: myOrgId, username: "", displayName: "", password: "" });
      setNewUserPerms(DEFAULT_NEW_PERMISSIONS);
      setCredentials({
        title: "用户创建成功",
        username: data.username,
        password: data.initialPassword,
      });
      await refreshAll();
    } catch (e) {
      setDialogError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitDisplayName() {
    if (!editUser) return;
    setBusy(true);
    setDialogError(null);
    try {
      await api(`/api/users/${editUser.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: editDisplayName.trim() }),
      });
      setEditUser(null);
      await refreshAll();
    } catch (e) {
      setDialogError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitPermissions() {
    if (!permUser) return;
    setBusy(true);
    setDialogError(null);
    try {
      await api(`/api/users/${permUser.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ permissions: permDraft }),
      });
      setPermUser(null);
      await refreshAll();
    } catch (e) {
      setDialogError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(user: UserRow) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/users/${user.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: user.status === "active" ? "disabled" : "active",
        }),
      });
      await refreshAll();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function doReset() {
    if (!resetUser) return;
    setBusy(true);
    setDialogError(null);
    try {
      const data = await api<{ username: string; initialPassword: string }>(
        `/api/users/${resetUser.id}/reset-password`,
        { method: "POST" },
      );
      setResetUser(null);
      setCredentials({
        title: "密码已重置",
        username: data.username,
        password: data.initialPassword,
      });
      await refreshAll();
    } catch (e) {
      setDialogError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const canCreateOrg = isAdmin || permissions.canCreateChildOrg;
  const canCreateUser = isAdmin || permissions.canCreateUser;
  const canRenameOrg = (org: Org) =>
    isAdmin ||
    (permissions.canCreateChildOrg &&
      org.path !== myOrgPath &&
      org.path.startsWith(myOrgPath));
  const canEditUser = (user: UserRow) =>
    user.id !== myUserId &&
    (isAdmin || (permissions.canCreateUser && user.role !== "admin"));

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">组织与用户</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            下级组织只能看到自己及更下级上传的资产
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setDialogError(null);
              setOrgName("");
              setOrgDialog(true);
            }}
            disabled={!canCreateOrg}
          >
            <Building2 className="h-4 w-4" />
            新建子组织
          </Button>
          <Button
            onClick={() => {
              setDialogError(null);
              setNewUser({ orgId: selectedOrgId ?? myOrgId, username: "", displayName: "", password: "" });
              setNewUserPerms(DEFAULT_NEW_PERMISSIONS);
              setUserDialog(true);
            }}
            disabled={!canCreateUser}
          >
            <Plus className="h-4 w-4" />
            新建用户
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="rounded-lg border bg-background">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="text-sm font-medium">组织树</div>
            <Badge variant="secondary">{orgs.length}</Badge>
          </div>
          <div className="max-h-[520px] overflow-auto p-2">
            <button
              type="button"
              onClick={() => {
                setSelectedOrgId(null);
                setPage(1);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm",
                selectedOrgId === null ? "bg-muted" : "hover:bg-muted/70",
              )}
            >
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4" />
                全部可见用户
              </span>
            </button>
            {orgs.map((org) => (
              <div key={org.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOrgId(org.id);
                    setPage(1);
                  }}
                  className={cn(
                    "flex flex-1 items-center justify-between rounded-md py-2 pr-2 text-left text-sm",
                    selectedOrgId === org.id ? "bg-muted" : "hover:bg-muted/70",
                  )}
                  style={{ paddingLeft: `${8 + org.depth * 14}px` }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{org.name}</span>
                    {org.id === myOrgId && (
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        我的
                      </Badge>
                    )}
                  </span>
                  <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                    {org.userCount}
                  </span>
                </button>
                {canRenameOrg(org) && (
                  <button
                    type="button"
                    title="重命名"
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => {
                      setDialogError(null);
                      setRenameOrg(org);
                      setRenameValue(org.name);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
            {orgs.length === 0 && !loading && (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                暂无可见组织
              </p>
            )}
          </div>
        </div>

        <div className="rounded-lg border bg-background">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div className="text-sm font-medium">
              {selectedOrg ? `${selectedOrg.name} 的用户` : "全部可见用户"}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                共 {total} 人
              </span>
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setKeyword(searchInput.trim());
                setPage(1);
              }}
            >
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="搜索用户名/显示名"
                className="h-8 w-48"
              />
              <Button type="submit" variant="outline" size="sm">
                <Search className="h-3.5 w-3.5" />
              </Button>
            </form>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">用户</th>
                  <th className="px-4 py-2 text-left font-medium">组织</th>
                  <th className="px-4 py-2 text-left font-medium">状态</th>
                  <th className="px-4 py-2 text-left font-medium">最近登录</th>
                  <th className="px-4 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} className="border-t">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{user.displayName}</span>
                        {user.role === "admin" && (
                          <Badge variant="secondary" className="text-[10px]">
                            管理员
                          </Badge>
                        )}
                        {user.mustChangePassword && (
                          <Badge variant="outline" className="text-[10px]">
                            待改密
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {user.username}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {user.orgName}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={user.status === "active" ? "success" : "outline"}
                      >
                        {user.status === "active" ? "启用" : "禁用"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {user.lastLoginAt
                        ? new Date(user.lastLoginAt).toLocaleString("zh-CN")
                        : "从未"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {canEditUser(user) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            title="修改显示名"
                            onClick={() => {
                              setDialogError(null);
                              setEditUser(user);
                              setEditDisplayName(user.displayName);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDialogError(null);
                            setPermUser(user);
                            setPermDraft({ ...user.permissions });
                          }}
                          disabled={user.id === myUserId}
                        >
                          <Shield className="h-3.5 w-3.5" />
                          权限
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDialogError(null);
                            setResetUser(user);
                          }}
                          disabled={user.id === myUserId}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          重置
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleStatus(user)}
                          disabled={user.id === myUserId || busy}
                        >
                          {user.status === "active" ? "禁用" : "启用"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-muted-foreground">
                      {loading ? "加载中…" : "暂无用户"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              第 {page} / {totalPages} 页
            </span>
            <div className="flex gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <Dialog open={orgDialog} onOpenChange={setOrgDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建子组织</DialogTitle>
            <DialogDescription>
              上级组织：{selectedOrg?.name ?? myOrgName}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="new-org-name">组织名称</Label>
            <Input
              id="new-org-name"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="例如：市场部"
            />
          </div>
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOrgDialog(false)}>
              取消
            </Button>
            <Button onClick={submitOrg} disabled={busy || !orgName.trim()}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={userDialog} onOpenChange={setUserDialog}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>新建用户</DialogTitle>
            <DialogDescription>
              用户首次登录需要修改密码；留空密码将自动生成。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="user-org">所属组织</Label>
              <select
                id="user-org"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={newUser.orgId}
                onChange={(e) => setNewUser({ ...newUser, orgId: e.target.value })}
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="user-username">用户名</Label>
                <Input
                  id="user-username"
                  value={newUser.username}
                  onChange={(e) =>
                    setNewUser({ ...newUser, username: e.target.value })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="user-display">显示名</Label>
                <Input
                  id="user-display"
                  value={newUser.displayName}
                  onChange={(e) =>
                    setNewUser({ ...newUser, displayName: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-password">初始密码（可选）</Label>
              <Input
                id="user-password"
                type="text"
                value={newUser.password}
                onChange={(e) =>
                  setNewUser({ ...newUser, password: e.target.value })
                }
                placeholder="留空自动生成 12 位随机密码"
              />
            </div>
            <div className="rounded-md border p-3">
              <div className="mb-2 text-sm font-medium">权限</div>
              <PermissionFields value={newUserPerms} onChange={setNewUserPerms} />
            </div>
          </div>
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setUserDialog(false)}>
              取消
            </Button>
            <Button
              onClick={submitUser}
              disabled={
                busy ||
                !newUser.username.trim() ||
                !newUser.displayName.trim() ||
                !newUser.orgId
              }
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(permUser)}
        onOpenChange={(open) => !open && setPermUser(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>权限设置</DialogTitle>
            <DialogDescription>
              {permUser?.displayName}（{permUser?.username}）
            </DialogDescription>
          </DialogHeader>
          <PermissionFields value={permDraft} onChange={setPermDraft} />
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPermUser(null)}>
              取消
            </Button>
            <Button onClick={submitPermissions} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(resetUser)}
        onOpenChange={(open) => !open && setResetUser(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重置密码</DialogTitle>
            <DialogDescription>
              将为 {resetUser?.displayName}（{resetUser?.username}）
              生成新的临时密码，并使该用户现有会话立即失效。
            </DialogDescription>
          </DialogHeader>
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetUser(null)}>
              取消
            </Button>
            <Button onClick={doReset} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              确认重置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(credentials)}
        onOpenChange={(open) => !open && setCredentials(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{credentials?.title}</DialogTitle>
            <DialogDescription>
              临时密码只显示一次，请立即复制并交给用户。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 rounded-md border bg-muted/40 p-4 font-mono text-sm">
            <div>
              <span className="text-muted-foreground">用户名：</span>
              {credentials?.username}
            </div>
            <div>
              <span className="text-muted-foreground">密码：</span>
              {credentials?.password}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (!credentials) return;
                navigator.clipboard
                  ?.writeText(
                    `用户名：${credentials.username}\n密码：${credentials.password}`,
                  )
                  .catch(() => undefined);
              }}
            >
              复制
            </Button>
            <Button onClick={() => setCredentials(null)}>知道了</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(renameOrg)}
        onOpenChange={(open) => !open && setRenameOrg(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名组织</DialogTitle>
            <DialogDescription>
              仅修改显示名称，组织层级与资产归属不变。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="rename-org">组织名称</Label>
            <Input
              id="rename-org"
              value={renameValue}
              maxLength={64}
              onChange={(e) => setRenameValue(e.target.value)}
            />
          </div>
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOrg(null)}>
              取消
            </Button>
            <Button
              onClick={submitRename}
              disabled={
                busy ||
                !renameValue.trim() ||
                renameValue.trim() === renameOrg?.name
              }
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editUser)}
        onOpenChange={(open) => !open && setEditUser(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>修改显示名</DialogTitle>
            <DialogDescription>
              {editUser?.username} · 仅修改展示名称，不影响登录用户名。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="edit-display-name">显示名</Label>
            <Input
              id="edit-display-name"
              value={editDisplayName}
              maxLength={64}
              onChange={(e) => setEditDisplayName(e.target.value)}
            />
          </div>
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditUser(null)}>
              取消
            </Button>
            <Button
              onClick={submitDisplayName}
              disabled={
                busy ||
                !editDisplayName.trim() ||
                editDisplayName.trim() === editUser?.displayName
              }
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
