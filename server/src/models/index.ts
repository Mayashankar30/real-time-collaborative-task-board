import { Board } from './board.model.js'
import { Card } from './card.model.js'
import { Activity } from './activity.model.js'
import { List } from './list.model.js'
import { Notification } from './notification.model.js'
import { User } from './user.model.js'
import { WorkspaceMember } from './workspace-member.model.js'
import { Workspace } from './workspace.model.js'

export { Activity, Board, Card, List, Notification, User, Workspace, WorkspaceMember }

export async function initializeModels(): Promise<void> {
  await Promise.all([
    User.init(),
    Workspace.init(),
    WorkspaceMember.init(),
    Board.init(),
    List.init(),
    Card.init(),
    Activity.init(),
    Notification.init(),
  ])
}
