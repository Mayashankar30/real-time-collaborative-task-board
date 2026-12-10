import { Board } from './board.model.js'
import { Card } from './card.model.js'
import { List } from './list.model.js'
import { User } from './user.model.js'
import { Workspace } from './workspace.model.js'

export { Board, Card, List, User, Workspace }

export async function initializeModels(): Promise<void> {
  await Promise.all([User.init(), Workspace.init(), Board.init(), List.init(), Card.init()])
}
