# 3. Tenancy

Tenancy keeps workspaces apart and decides where each one lives.

## Main parts

| Part                | What it covers                                  |
| ------------------- | ----------------------------------------------- |
| Workspaces          | The tenant boundary and workspace settings      |
| Placement           | Shared or isolated database, and sharding       |
| Control plane       | Workspace directory and platform administration |
| Workspace lifecycle | Create, suspend, move, export and delete        |
| Fairness            | Limits that stop one workspace slowing others   |

## Connects to

- **Data** carries the workspace in every key.
- **Identity** decides which workspaces a person can open.
- **Operations** migrates and backs up many databases.

## Direction so far

- Shared and isolated workspaces use one data model.
- Large deployments grow by sharding on workspace.
- The control plane is run through a system workspace. It gives no access to tenant data.

## Detail pages

- Isolation and control plane: shared and isolated placement, and what the control plane holds
- Lifecycle and moves: workspace states, and how to create, move, export and delete one safely
- Routing and placement: how a request finds its database, and what works in a control plane outage
- Sharing and limits: grouping, shared content, cross-workspace reports, plans and noisy neighbors
