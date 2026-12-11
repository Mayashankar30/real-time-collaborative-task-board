import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canAssignMemberRole,
  canManageMember,
  hasWorkspacePermission,
} from './workspace.permissions.js'
import { workspaceRoles, type WorkspacePermission } from './workspace.types.js'

test('workspace permissions separate workspace-level actions by role', () => {
  const permissions: WorkspacePermission[] = [
    'view',
    'update',
    'delete',
    'invite',
    'manageMembers',
    'manageBoards',
    'manageLists',
    'manageCards',
    'viewActivity',
  ]
  assert.deepEqual(
    workspaceRoles.map((role) =>
      permissions.map((permission) => hasWorkspacePermission(role, permission)),
    ),
    [
      [true, true, true, true, true, true, true, true, true],
      [true, true, false, true, true, true, true, true, true],
      [true, false, false, false, false, false, false, true, false],
      [true, false, false, false, false, false, false, false, false],
    ],
  )
})

test('admins can manage only Member and Viewer roles; Owners cannot assign Owner', () => {
  assert.equal(canManageMember('Admin', 'Admin'), false)
  assert.equal(canManageMember('Admin', 'Member'), true)
  assert.equal(canManageMember('Owner', 'Admin'), true)

  assert.equal(canAssignMemberRole('Admin', 'Member', 'Viewer'), true)
  assert.equal(canAssignMemberRole('Admin', 'Viewer', 'Admin'), false)
  assert.equal(canAssignMemberRole('Owner', 'Admin', 'Member'), true)
})
