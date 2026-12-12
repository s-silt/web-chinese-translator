import type { PageDictionary } from '../../../core/types'
const ORG = '([\\w.-]+)'
const BRANCH = '([\\w./-]+)'
/**
 * 代码、规划和自动化（Copilot、Actions、Web 钩子除外）：存储库常规设置（默认分支、提交签署、默认标签）、
 * 自定义属性、规划（议题类型、议题字段）、Codespaces、沙盒、讨论、软件包、Pages、项目、
 * 托管计算网络。
 * 个人设置、存储库设置、项目、议题标签已收录为 static 的词条（默认分支说明、软件包与 Pages 域验证、
 * 项目字段、标签表单等）不再重复，译法以那里为准。
 */
export default {
  static: {
    // 存储库：默认分支
    'Choose the default branch for new repositories in this organization. You might want to change the default name due to different workflows, or because your integrations still require “master” as the default branch name. You can always change the default branch name on individual repositories.':
      '为此组织中的新存储库选择默认分支。你可能因工作流不同，或集成仍要求使用“master”作为默认分支名称而需要更改默认名称。你随时可以更改单个存储库的默认分支名称。',
    'Change default branch name now': '立即更改默认分支名称',
    // 存储库：提交签署
    'Commit signoff': '提交签署',
    "Choose whether repositories will require contributors to sign off on commits they make through GitHub's web interface. Signing off is a way for contributors to affirm that their commit complies with the repository's terms, commonly the":
      '选择存储库是否要求贡献者签署其通过 GitHub 网页界面所做的提交。签署是贡献者确认其提交符合存储库条款的一种方式，通常为',
    'Choose whether repositories will require contributors to sign off on commits they make through GitHub’s web interface. Signing off is a way for contributors to affirm that their commit complies with the repository’s terms, commonly the':
      '选择存储库是否要求贡献者签署其通过 GitHub 网页界面所做的提交。签署是贡献者确认其提交符合存储库条款的一种方式，通常为',
    'Developer Certificate of Origin (DCO)': '开发者来源证书 (DCO)',
    'Learn more about signing off on commits': '了解提交签署',
    'Require signoff on web-based commits for all repositories in this organization':
      '为此组织中的所有存储库要求签署网页提交',
    'Each repository chooses whether to require signoff on web-based commits': '由各存储库自行选择是否要求签署网页提交',
    'Commit signoff settings were updated.': '已更新提交签署设置。',
    'Require contributors to sign off on web-based commits': '要求贡献者签署网页提交',
    // 存储库：默认标签
    'Repository labels': '存储库标签',
    'Set the labels that will be included when a new repository is created in this organization.':
      '设置在此组织中创建新存储库时默认包含的标签。',
    'Learn more about managing default labels for your organization.': '了解如何管理组织的默认标签。',
    'Are you sure? Deleting a label will remove as a default, and no future repositories will receive this label when created.':
      '确定吗？删除标签后，它将不再作为默认标签，今后创建的存储库都不会包含此标签。',
    // 自定义属性
    'Custom properties allow you to decorate your repositories with information such as compliance frameworks, data sensitivity, or project details.':
      '自定义属性可为存储库添加合规框架、数据敏感性或项目详细信息等内容。',
    'New property': '新建属性',
    'Set values': '设置值',
    'Save property': '保存属性',
    'Delete property': '删除属性',
    'Edit property': '编辑属性',
    'Edit properties': '编辑属性',
    'Allowed values': '允许的值',
    'Default value': '默认值',
    'Allow repository actors to set this property': '允许存储库参与者设置此属性',
    'When enabled, repository users and apps with the repository-level "custom properties" fine-grained permission will be able to set and update the property value for their repository.':
      '启用后，拥有存储库级“自定义属性”精细权限的存储库用户和应用可以为其存储库设置和更新此属性值。',
    'Require this property for all repositories': '要求所有存储库设置此属性',
    'Repositories that don’t have an explicit value for this property will inherit the default value.':
      '未明确设置此属性值的存储库将继承默认值。',
    "Repositories that don't have an explicit value for this property will inherit the default value.":
      '未明确设置此属性值的存储库将继承默认值。',
    'Require explicit user-specified values': '要求用户明确指定值',
    'Accept suggestion': '接受建议',
    'True/false': '真/假',
    'No custom properties': '暂无自定义属性',
    'Repository custom property suggestions': '存储库自定义属性建议',
    // 规划：议题类型、议题字段
    'Create new type': '新建类型',
    'Type name': '类型名称',
    'Pinned issue fields': '置顶的议题字段',
    'Field Visibility': '字段可见性',
    'Field visibility': '字段可见性',
    'Organization only': '仅限组织',
    'Pin to types': '置顶到类型',
    'Issues without a type': '无类型的议题',
    'Save field': '保存字段',
    'Single-select': '单选',
    // Codespaces
    'To manage Codespace ownership settings, please': '要管理代码空间所有权设置，请',
    'to enable your organization.': '以便为组织启用。',
    'Codespaces access': '代码空间访问权限',
    "Manage access to GitHub Codespaces for your organization's members on private and internal repositories. Codespaces are always available on public repositories.":
      '管理组织成员在专用和内部存储库中使用 GitHub 代码空间的权限。公共存储库始终可以使用代码空间。',
    'Manage access to GitHub Codespaces for your organization’s members on private and internal repositories. Codespaces are always available on public repositories.':
      '管理组织成员在专用和内部存储库中使用 GitHub 代码空间的权限。公共存储库始终可以使用代码空间。',
    // 「By enabling Codespaces, you agree to GitHub’s」<a>条款</a>「and approve of these terms …」：原文无逗号，译文不加
    'By enabling Codespaces, you agree to GitHub’s': '启用代码空间即表示你同意 GitHub 的',
    "By enabling Codespaces, you agree to GitHub's": '启用代码空间即表示你同意 GitHub 的',
    'additional products and features terms': '附加产品和功能条款',
    'and approve of these terms on behalf of your organization.': '并代表你的组织批准这些条款。',
    'Disable GitHub Codespaces for all organization owned private and internal repositories':
      '为组织拥有的所有专用和内部存储库禁用 GitHub 代码空间',
    'Enable for specific members or teams': '为特定成员或团队启用',
    'Enable GitHub Codespaces for specific organization members or teams on all organization owned private and internal repositories':
      '为特定组织成员或团队在组织拥有的所有专用和内部存储库中启用 GitHub 代码空间',
    'Enable for all members': '为所有成员启用',
    'Enable GitHub Codespaces for all organization members on all organization owned private and internal repositories':
      '为所有组织成员在组织拥有的所有专用和内部存储库中启用 GitHub 代码空间',
    'Enable for all members and outside collaborators': '为所有成员和外部协作者启用',
    'Enable GitHub Codespaces for all organization members and outside collaborators on all organization owned private and internal repositories':
      '为所有组织成员和外部协作者在组织拥有的所有专用和内部存储库中启用 GitHub 代码空间',
    'Codespace ownership': '代码空间所有权',
    'Control who owns codespaces created by your organization’s members on organization owned repositories. Codespace ownership dictates who is billed for usage, whose policies apply, and where audit logs are sent.':
      '控制组织成员在组织拥有的存储库中创建的代码空间归谁所有。所有权决定由谁支付使用费用、适用谁的策略，以及审核日志发送到哪里。',
    "Control who owns codespaces created by your organization's members on organization owned repositories. Codespace ownership dictates who is billed for usage, whose policies apply, and where audit logs are sent.":
      '控制组织成员在组织拥有的存储库中创建的代码空间归谁所有。所有权决定由谁支付使用费用、适用谁的策略，以及审核日志发送到哪里。',
    'Organization ownership': '组织所有',
    'All codespaces created by your organization’s members on your organization’s repositories are owned by the organization':
      '组织成员在组织存储库中创建的所有代码空间都归组织所有',
    "All codespaces created by your organization's members on your organization's repositories are owned by the organization":
      '组织成员在组织存储库中创建的所有代码空间都归组织所有',
    'User ownership': '用户所有',
    'All codespaces created by your organization’s members on your organization’s repositories are owned by the creating member':
      '组织成员在组织存储库中创建的所有代码空间都归创建者所有',
    "All codespaces created by your organization's members on your organization's repositories are owned by the creating member":
      '组织成员在组织存储库中创建的所有代码空间都归创建者所有',
    'Any codespaces created on organization owned repositories and owned by organization members or collaborators with codespaces access will transfer ownership to your organization.':
      '在组织拥有的存储库中创建、且归有代码空间访问权限的组织成员或协作者所有的代码空间，其所有权将转让给组织。',
    'All codespaces currently owned by your organization will transfer ownership to the creating user.':
      '当前归组织所有的所有代码空间，其所有权将转让给创建者。',
    'Update GitHub Codespaces ownership settings?': '更新 GitHub 代码空间所有权设置？',
    'Codespace policies': '代码空间策略',
    'Create Policy': '创建策略',
    'Create policy': '创建策略',
    'Policy name': '策略名称',
    'Policy name is too long (maximum is 64 characters)': '策略名称过长（最多 64 个字符）',
    "Policy name can't be blank": '策略名称不能为空',
    'Policy name can’t be blank': '策略名称不能为空',
    'Add constraint': '添加约束',
    'Machine types': '机器类型',
    'Maximum codespaces per user': '每个用户的代码空间数量上限',
    'Maximum idle timeout': '最长空闲超时',
    'Retention period': '保留期',
    'Base images': '基础映像',
    'Port visibility': '端口可见性',
    'Change policy target': '更改策略目标',
    'Delete policy': '删除策略',
    // 沙盒
    'Cloud sandbox access': '云沙盒访问权限',
    "Manage cloud sandbox access for your organization's members.": '管理组织成员对云沙盒的访问权限。',
    'Manage cloud sandbox access for your organization’s members.': '管理组织成员对云沙盒的访问权限。',
    'If preview features are enabled, you agree to the': '启用预览功能即表示你同意',
    'Pre-Release Terms': '预发行条款',
    'Cloud sandbox access is not available for organization members.': '组织成员无法使用云沙盒。',
    'Members of this organization can use cloud sandboxes.': '此组织的成员可以使用云沙盒。',
    // 讨论
    'Discussions for your organization': '组织讨论',
    'Setting up Discussions for your organization will allow you to broadcast updates, answer questions, and hold conversations for the entire organization.':
      '为组织设置讨论后，你可以面向整个组织发布动态、解答问题和开展交流。',
    'Enable discussions for this organization': '为此组织启用讨论',
    'Choose a source repository that will host the discussions.': '选择用于承载讨论的源存储库。',
    // 原文界面名无引号，译文不加
    'All discussions on the source repository will be surfaced to the organization Discussions tab.':
      '源存储库中的所有讨论都将显示在组织的讨论标签页中。',
    'Permissions from the repository will be applied to the organization Discussions. By default, all members of the organization will be able to create and comment on discussions.':
      '存储库的权限将应用于组织讨论。默认情况下，组织的所有成员都可以创建讨论并发表评论。',
    'Members can now share updates or ask questions to the entire organization.':
      '成员现在可以面向整个组织分享动态或提问。',
    'For more information, see our documentation.': '详情请参阅我们的文档。',
    'Choose a repository': '选择存储库',
    'Search for a repository': '搜索存储库',
    'Organization discussions has been set up!': '组织讨论已设置完成！',
    // 项目
    'Projects on GitHub help you organize and prioritize your work. You can create projects for specific feature work, comprehensive roadmaps, or even release checklists.':
      'GitHub 上的项目可以帮助你组织工作并安排优先级。你可以为特定功能、完整的路线图甚至发布检查清单创建项目。',
    'Enable Projects for the organization': '为组织启用项目',
    'This allows members to create projects for the': '这将允许成员为',
    'organization. Members can create projects to organize and track issues from any':
      '组织创建项目。成员可以创建项目来组织和跟踪任意',
    '-owned repository.': '所拥有存储库中的议题。',
    'Allow members to change project visibilities for this organization': '允许成员更改此组织的项目可见性',
    'If enabled, members with admin permissions on a project can make the project public or private. If disabled, only organization owners can make the project public or private. All projects are private by default.':
      '启用后，拥有项目管理员权限的成员可以将项目设为公共或专用。禁用后，只有组织所有者可以更改项目的公共或专用状态。所有项目默认为专用。',
    'Recommended templates': '推荐模板',
    'Customize a selection of recommended project templates for this organization. These templates will be surfaced first when a member of the organization creates a new project.':
      '为此组织自定义一组推荐的项目模板。组织成员创建新项目时，这些模板将优先显示。',
    'Create your first GitHub project template': '创建你的第一个 GitHub 项目模板',
    'Customize recommended templates': '自定义推荐模板',
    // 托管计算网络
    'Network configurations': '网络配置',
    'New network configuration': '新建网络配置',
    'Azure private network': 'Azure 专用网络',
    'Add Azure Virtual Network': '添加 Azure 虚拟网络',
    'Enable failover VNET': '启用故障转移 VNET',
    'Disable failover VNET': '禁用故障转移 VNET',
    'Add failover network': '添加故障转移网络',
    'Edit configuration': '编辑配置',
    'Network settings resource ID': '网络设置资源 ID',
    'Failover network': '故障转移网络',
  },
  scoped: {
    // 与个人设置、存储库设置共用
    'Description (optional)': '描述（可选）',
    Color: '颜色',
    'Get a new color': '换一种颜色',
    'Choose from default colors:': '从默认颜色中选择：',
    label: '个标签',
    labels: '个标签',
    Properties: '属性',
    // 不收录 Type：与全局搜索提示「Type / to search」同形
    Text: '文本',
    Number: '数字',
    'Learn more about custom properties.': '了解自定义属性。',
    // 存储库默认设置：默认分支、主题
    'Choose the default branch for new repositories in this organization.': '为此组织中的新存储库选择默认分支。',
    'Repository topics': '存储库主题',
    // 自定义属性：定义、设置值、删除
    'Property name': '属性名称',
    'Add value': '添加值',
    'No value': '无值',
    'No default value': '无默认值',
    'Edit custom properties': '编辑自定义属性',
    'Repository custom properties': '存储库自定义属性',
    'Property values': '属性值',
    'Set property values': '设置属性值',
    'Update values': '更新值',
    'Values updated': '值已更新',
    'Property saved': '属性已保存',
    'Property deleted': '属性已删除',
    'Delete custom property': '删除自定义属性',
    'Are you sure you want to delete this property?': '确定要删除此属性吗？',
    'This will remove the property and all its values from repositories.': '这将从存储库中移除该属性及其所有值。',
    'Deleting this property will remove its values from all repositories.': '删除此属性将从所有存储库中移除其值。',
    // 规划：议题类型、议题字段
    'Create type': '创建类型',
    'Edit type': '编辑类型',
    'Save type': '保存类型',
    'Enable type': '启用类型',
    'Disable type': '禁用类型',
    'Delete type': '删除类型',
    'Disabled types': '已禁用的类型',
    'Create field': '创建字段',
    // Pages：已验证的域
    'Verify domain': '验证域',
    'Delete domain': '删除域',
    // 项目（经典）
    'Enable projects (classic) for the organization': '为组织启用项目（经典）',
    // 软件包（与个人设置共用）
    'Package creation': '软件包创建',
    'Members will be able to publish only the selected visibility types for packages and containers. Outside collaborators can never publish packages or containers.':
      '成员只能发布所选可见性类型的软件包和容器。外部协作者始终无法发布软件包或容器。',
    'Members will be able to create public packages, visible to anyone.': '成员可以创建对所有人可见的公共软件包。',
    'Members will be able to create private packages, visible to organization members with permission.':
      '成员可以创建专用软件包，仅对有权限的组织成员可见。',
    'Members will be able to create internal packages, visible to all organization/enterprise members.':
      '成员可以创建内部软件包，对所有组织/企业成员可见。',
    'Default package settings': '默认软件包设置',
    'Default Package Settings': '默认软件包设置',
    'Deleted packages': '已删除的软件包',
    'These are packages that have been previously deleted belonging to this organization. You can restore a package deleted within the last 30 days.':
      '以下是此组织之前删除的软件包。你可以恢复最近 30 天内删除的软件包。',
    // Pages（与个人设置共用）
    'There are no verified domains for this organization.': '此组织暂无已验证的域。',
  },
  regexp: [
    [
      new RegExp(`^New repositories created in ${ORG} will use ${BRANCH} as their default branch\\.$`),
      '在 $1 中创建的新存储库将使用 $2 作为默认分支。',
    ],
    [new RegExp(`^Your default branch name will be ${BRANCH}$`), '默认分支名称将为 $1'],
    [/^(\d+) labels?$/, '$1 个标签'],
    [/^(\d+) properties$/, '$1 个属性'],
    [/^(\d+) property$/, '$1 个属性'],
    [/^(\d+) issue types?$/, '$1 个议题类型'],
    [/^(\d+) issue fields?$/, '$1 个议题字段'],
    [/^(\d+) network configurations?$/, '$1 个网络配置'],
    [new RegExp(`^No recoverable packages were found for ${ORG}\\.$`), '未找到 $1 中可恢复的软件包。'],
    [
      /^Successfully verified ([\w-]+(?:\.[\w-]+)+?)(\.?)$/,
      (_, domain: string, dot: string) => `已成功验证 ${domain}${dot ? '。' : ''}`,
    ],
  ],
} satisfies PageDictionary
