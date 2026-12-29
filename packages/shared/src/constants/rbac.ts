/**
 * RBAC 预置角色、数据范围、功能权限的唯一数据源
 *
 * 使用约定：
 * 1. 角色是「职责模板」，不是继承层级；管理边界由 UserRole 的组织范围决定。
 * 2. 角色编码、权限编码是稳定标识，Seed、后端守卫、前端展示都引用这里。
 * 3. 本文件只描述系统预置数据，不包含任何运行时授权逻辑。
 * 4. 角色与菜单的关联只维护 PAGE 编码；DIRECTORY 由菜单树自动补齐。
 * 5. 只登记后端真实存在的接口能力，不预埋尚未实现的业务权限。
 */

/** 七个预置角色编码 */
export const RoleCode = {
  PLATFORM_SUPER_ADMIN: 'PLATFORM_SUPER_ADMIN',
  SCHOOL_ADMIN: 'SCHOOL_ADMIN',
  DEPARTMENT_ADMIN: 'DEPARTMENT_ADMIN',
  MAJOR_ADMIN: 'MAJOR_ADMIN',
  CLASS_COORDINATOR: 'CLASS_COORDINATOR',
  TEACHER: 'TEACHER',
  STUDENT: 'STUDENT',
} as const

export type RoleCode = (typeof RoleCode)[keyof typeof RoleCode]

/**
 * 旧版超级管理员角色编码。
 *
 * 重建后不再使用，仅保留常量供历史数据识别与审计展示。
 */
export const LEGACY_SUPER_ADMIN_ROLE_CODE = 'SUPER_ADMIN'

/**
 * 不参与运行时分配的角色编码。
 *
 * - PLATFORM_SUPER_ADMIN：仅作为系统初始化与技术维护模板，Seed 不创建账号；
 * - SUPER_ADMIN：旧版编码，仅用于历史数据识别与审计展示；
 * - COUNSELOR：辅导员是业务身份（人员档案 + 班级负责关系），不是第八个 RBAC 角色。
 *
 * 这些编码可以存在于角色模板表，但任何角色分配接口都不得授予。
 */
export const NON_ASSIGNABLE_ROLE_CODES: readonly string[] = [
  RoleCode.PLATFORM_SUPER_ADMIN,
  LEGACY_SUPER_ADMIN_ROLE_CODE,
  'COUNSELOR',
]

/** 数据范围，与 Prisma 的 DataScope 枚举保持一致 */
export const DataScope = {
  GLOBAL: 'GLOBAL',
  SCHOOL: 'SCHOOL',
  DEPARTMENT: 'DEPARTMENT',
  MAJOR: 'MAJOR',
  CLASS: 'CLASS',
  ASSIGNED: 'ASSIGNED',
  SELF: 'SELF',
} as const

export type DataScope = (typeof DataScope)[keyof typeof DataScope]

/** 功能权限编码：resource:action，菜单可见性与之无关 */
export const PermissionCode = {
  // RBAC
  RBAC_ROLE_READ: 'rbac:role:read',
  ROLE_ASSIGNMENT_READ: 'rbac:role-assignment:read',
  ROLE_ASSIGNMENT_ASSIGN: 'rbac:role-assignment:assign',
  ROLE_ASSIGNMENT_REVOKE: 'rbac:role-assignment:revoke',

  // 组织架构
  ORGANIZATION_READ: 'organization:unit:read',
  ORGANIZATION_CREATE: 'organization:unit:create',
  ORGANIZATION_UPDATE: 'organization:unit:update',

  // 用户账号
  USER_READ: 'user:read',
  USER_CREATE: 'user:create',
  USER_UPDATE: 'user:update',

  // 学生档案
  STUDENT_PROFILE_READ: 'student:profile:read',
  STUDENT_PROFILE_CREATE: 'student:profile:create',
  STUDENT_PROFILE_UPDATE: 'student:profile:update',
  STUDENT_PROFILE_TRANSFER: 'student:profile:transfer',
  STUDENT_PROFILE_STATUS_UPDATE: 'student:profile:status:update',

  // 工作人员档案
  PERSONNEL_PROFILE_READ: 'personnel:profile:read',
  PERSONNEL_PROFILE_CREATE: 'personnel:profile:create',
  PERSONNEL_PROFILE_UPDATE: 'personnel:profile:update',

  // 教师档案
  TEACHER_PROFILE_READ: 'teacher:profile:read',
  TEACHER_PROFILE_CREATE: 'teacher:profile:create',
  TEACHER_PROFILE_UPDATE: 'teacher:profile:update',
  TEACHER_PROFILE_STATUS_UPDATE: 'teacher:profile:status:update',

  // 班主任任职
  CLASS_DUTY_READ: 'organization:class-duty:read',
  CLASS_DUTY_ASSIGN: 'organization:class-duty:assign',
  CLASS_DUTY_REVOKE: 'organization:class-duty:revoke',

  // 辅导员分配
  COUNSELOR_READ: 'organization:counselor:read',
  COUNSELOR_ASSIGN: 'organization:counselor:assign',
  COUNSELOR_REVOKE: 'organization:counselor:revoke',

  // 协管资格特殊覆盖
  COORDINATOR_OVERRIDE_READ: 'coordinator:override:read',
  COORDINATOR_OVERRIDE_GRANT: 'coordinator:override:grant',
  COORDINATOR_OVERRIDE_REVOKE: 'coordinator:override:revoke',

  // 审计
  AUDIT_LOG_READ: 'audit:log:read',

  // 毕业批次
  GRADUATION_BATCH_READ: 'graduation:batch:read',
  GRADUATION_BATCH_CREATE: 'graduation:batch:create',
  GRADUATION_BATCH_TRANSITION: 'graduation:batch:transition',

  // 批次学生名单
  GRADUATION_BATCH_STUDENT_READ: 'graduation:batch-student:read',
  GRADUATION_BATCH_STUDENT_IMPORT: 'graduation:batch-student:import',
  GRADUATION_BATCH_DELETE: 'graduation:batch:delete',

  // 师生指导关系
  SUPERVISION_READ: 'supervision:assignment:read',
  SUPERVISION_ASSIGN: 'supervision:assignment:assign',
  SUPERVISION_REVOKE: 'supervision:assignment:revoke',
  SUPERVISION_REASSIGN: 'supervision:assignment:reassign',

  // 毕业论文（设计）
  GRADUATION_TOPIC_READ: 'graduation:topic:read',
  GRADUATION_TOPIC_CREATE: 'graduation:topic:create',
  GRADUATION_TOPIC_REVIEW: 'graduation:topic:review',
  GRADUATION_PROGRESS_READ: 'graduation:progress:read',
  GRADUATION_MATERIAL_READ: 'graduation:material:read',
  GRADUATION_MATERIAL_UPLOAD: 'graduation:material:upload',
  GRADUATION_MATERIAL_REVIEW: 'graduation:material:review',
  GRADUATION_DEFENSE_READ: 'graduation:defense:read',
  GRADUATION_DEFENSE_MANAGE: 'graduation:defense:manage',
  GRADUATION_GRADE_READ: 'graduation:grade:read',
  GRADUATION_GRADE_WRITE: 'graduation:grade:write',

  // 双向选择与选题
  SELECTION_ROUND_READ: 'selection:round:read',
  SELECTION_ROUND_MANAGE: 'selection:round:manage',
  SELECTION_PARTICIPATION_UNLOCK: 'selection:participation:unlock',
  SELECTION_PREFERENCE_SUBMIT: 'selection:preference:submit',
  SELECTION_PREFERENCE_UNLOCK: 'selection:preference:unlock',
  SELECTION_SHORTLIST_MANAGE: 'selection:shortlist:manage',
  SELECTION_MATCH_RUN: 'selection:match:run',
  SELECTION_COORDINATE: 'selection:coordinate',
  SELECTION_PUBLISH: 'selection:publish',
  SELECTION_ADJUSTMENT_PROPOSE: 'selection:adjustment:propose',
  SELECTION_ADJUSTMENT_CONFIRM: 'selection:adjustment:confirm',

  // 系统设置
  SYSTEM_SETTING_READ: 'system:setting:read',
  SYSTEM_SETTING_UPDATE: 'system:setting:update',
  SYSTEM_FILE_READ: 'system:file:read',
  SYSTEM_FILE_DELETE: 'system:file:delete',
} as const

export type PermissionCode = (typeof PermissionCode)[keyof typeof PermissionCode]

export interface RoleDefinition {
  code: RoleCode
  name: string
  description: string
  dataScope: DataScope
}

/** 七个预置角色：职责不同、彼此平级，不存在继承关系 */
export const PRESET_ROLES: readonly RoleDefinition[] = [
  {
    code: RoleCode.PLATFORM_SUPER_ADMIN,
    name: '平台超级管理员',
    description: '系统初始化与技术维护，不承担学校日常业务；仅作为角色模板保留，Seed 不创建账号',
    dataScope: DataScope.GLOBAL,
  },
  {
    code: RoleCode.SCHOOL_ADMIN,
    name: '学校管理员',
    description: '全校组织架构、人员与毕业设计业务管理',
    dataScope: DataScope.SCHOOL,
  },
  {
    code: RoleCode.DEPARTMENT_ADMIN,
    name: '院系管理员',
    description: '指定院系及其下级组织的管理',
    dataScope: DataScope.DEPARTMENT,
  },
  {
    code: RoleCode.MAJOR_ADMIN,
    name: '专业管理员',
    description: '指定专业及其下级班级的管理',
    dataScope: DataScope.MAJOR,
  },
  {
    code: RoleCode.CLASS_COORDINATOR,
    name: '班级事务协管员',
    description: '协助指定班级的日常事务与进度跟进',
    dataScope: DataScope.CLASS,
  },
  {
    code: RoleCode.TEACHER,
    name: '教师',
    description: '指导、评审分配给自己的学生与项目',
    dataScope: DataScope.ASSIGNED,
  },
  {
    code: RoleCode.STUDENT,
    name: '学生',
    description: '本人选题、毕业设计与论文提交等个人业务',
    dataScope: DataScope.SELF,
  },
] as const

export interface PermissionDefinition {
  code: PermissionCode
  name: string
  moduleName: string
  action: string
  description: string
}

/**
 * 预置功能权限
 *
 * 只登记当前系统真实存在（或本次 Phase 1 落地）的接口能力。
 */
export const PRESET_PERMISSIONS: readonly PermissionDefinition[] = [
  {
    code: PermissionCode.RBAC_ROLE_READ,
    name: '查看角色列表与详情',
    moduleName: 'rbac',
    action: 'role:read',
    description: '读取系统预置角色模板，用于角色分配界面',
  },
  {
    code: PermissionCode.ROLE_ASSIGNMENT_READ,
    name: '查看角色授权',
    moduleName: 'rbac',
    action: 'role-assignment:read',
    description: '查看授权范围内的用户角色与授权历史',
  },
  {
    code: PermissionCode.ROLE_ASSIGNMENT_ASSIGN,
    name: '分配角色',
    moduleName: 'rbac',
    action: 'role-assignment:assign',
    description: '在授权范围内为用户分配角色',
  },
  {
    code: PermissionCode.ROLE_ASSIGNMENT_REVOKE,
    name: '撤销角色',
    moduleName: 'rbac',
    action: 'role-assignment:revoke',
    description: '撤销角色授权并写入不可变历史',
  },
  {
    code: PermissionCode.ORGANIZATION_READ,
    name: '查看组织树',
    moduleName: 'organization',
    action: 'unit:read',
    description: '查看组织节点及其层级结构',
  },
  {
    code: PermissionCode.ORGANIZATION_CREATE,
    name: '创建组织节点',
    moduleName: 'organization',
    action: 'unit:create',
    description: '在授权范围内创建院系、专业或班级',
  },
  {
    code: PermissionCode.ORGANIZATION_UPDATE,
    name: '修改组织节点',
    moduleName: 'organization',
    action: 'unit:update',
    description: '修改授权范围内组织节点的名称、排序与状态',
  },
  {
    code: PermissionCode.USER_READ,
    name: '查看用户账号',
    moduleName: 'user',
    action: 'read',
    description: '在授权组织范围内分页查询用户账号与详情',
  },
  {
    code: PermissionCode.USER_CREATE,
    name: '创建用户账号',
    moduleName: 'user',
    action: 'create',
    description: '为教职工或学生创建登录账号（不含公开注册）',
  },
  {
    code: PermissionCode.USER_UPDATE,
    name: '修改用户账号',
    moduleName: 'user',
    action: 'update',
    description: '修改账号状态、联系方式与头像，不包含学号工号与组织归属',
  },
  {
    code: PermissionCode.STUDENT_PROFILE_READ,
    name: '查看学生档案',
    moduleName: 'student',
    action: 'profile:read',
    description: '查询授权班级范围内的学生档案',
  },
  {
    code: PermissionCode.STUDENT_PROFILE_CREATE,
    name: '创建学生档案',
    moduleName: 'student',
    action: 'profile:create',
    description: '为已存在的用户创建学生档案并指定班级',
  },
  {
    code: PermissionCode.STUDENT_PROFILE_UPDATE,
    name: '修改学生档案',
    moduleName: 'student',
    action: 'profile:update',
    description: '修改学号、入学年份与班级等基础信息',
  },
  {
    code: PermissionCode.STUDENT_PROFILE_TRANSFER,
    name: '学生转班',
    moduleName: 'student',
    action: 'profile:transfer',
    description: '在授权范围内将学生转入目标班级并保留转班历史',
  },
  {
    code: PermissionCode.STUDENT_PROFILE_STATUS_UPDATE,
    name: '修改学籍状态',
    moduleName: 'student',
    action: 'profile:status:update',
    description: '修改学生休学、毕业、退学等学籍状态',
  },
  {
    code: PermissionCode.PERSONNEL_PROFILE_READ,
    name: '查看工作人员档案',
    moduleName: 'personnel',
    action: 'profile:read',
    description: '查询授权组织范围内的工作人员档案',
  },
  {
    code: PermissionCode.PERSONNEL_PROFILE_CREATE,
    name: '创建工作人员档案',
    moduleName: 'personnel',
    action: 'profile:create',
    description: '为已存在的用户创建工作人员档案并指定正式组织归属',
  },
  {
    code: PermissionCode.PERSONNEL_PROFILE_UPDATE,
    name: '修改工作人员档案',
    moduleName: 'personnel',
    action: 'profile:update',
    description: '修改工号、岗位、正式组织归属与任职状态',
  },
  {
    code: PermissionCode.TEACHER_PROFILE_READ,
    name: '查看教师档案',
    moduleName: 'teacher',
    action: 'profile:read',
    description: '查询授权院系范围内的教师档案',
  },
  {
    code: PermissionCode.TEACHER_PROFILE_CREATE,
    name: '创建教师档案',
    moduleName: 'teacher',
    action: 'profile:create',
    description: '为已存在的工作人员档案创建教师身份',
  },
  {
    code: PermissionCode.TEACHER_PROFILE_UPDATE,
    name: '修改教师档案',
    moduleName: 'teacher',
    action: 'profile:update',
    description: '修改职称、教师编号与专业资料',
  },
  {
    code: PermissionCode.TEACHER_PROFILE_STATUS_UPDATE,
    name: '修改教师在职状态',
    moduleName: 'teacher',
    action: 'profile:status:update',
    description: '修改教师在职、请假、离职状态并重算协管资格',
  },
  {
    code: PermissionCode.CLASS_DUTY_READ,
    name: '查看班主任任职',
    moduleName: 'organization',
    action: 'class-duty:read',
    description: '查询授权班级范围内的班主任任职与历史',
  },
  {
    code: PermissionCode.CLASS_DUTY_ASSIGN,
    name: '创建班主任任职',
    moduleName: 'organization',
    action: 'class-duty:assign',
    description: '为在职教师创建班主任任职',
  },
  {
    code: PermissionCode.CLASS_DUTY_REVOKE,
    name: '撤销班主任任职',
    moduleName: 'organization',
    action: 'class-duty:revoke',
    description: '撤销班主任任职并重算协管员资格',
  },
  {
    code: PermissionCode.COUNSELOR_READ,
    name: '查看辅导员分配',
    moduleName: 'organization',
    action: 'counselor:read',
    description: '查询授权班级范围内的辅导员分配与历史',
  },
  {
    code: PermissionCode.COUNSELOR_ASSIGN,
    name: '创建辅导员分配',
    moduleName: 'organization',
    action: 'counselor:assign',
    description: '为辅导员账号创建班级分配',
  },
  {
    code: PermissionCode.COUNSELOR_REVOKE,
    name: '撤销辅导员分配',
    moduleName: 'organization',
    action: 'counselor:revoke',
    description: '撤销辅导员分配并重算协管员资格',
  },
  {
    code: PermissionCode.COORDINATOR_OVERRIDE_READ,
    name: '查看特殊覆盖授权',
    moduleName: 'coordinator',
    action: 'override:read',
    description: '查询协管员资格特殊覆盖授权历史',
  },
  {
    code: PermissionCode.COORDINATOR_OVERRIDE_GRANT,
    name: '创建特殊覆盖授权',
    moduleName: 'coordinator',
    action: 'override:grant',
    description: '仅学校管理员可对指定人员在指定班级授予协管员资格',
  },
  {
    code: PermissionCode.COORDINATOR_OVERRIDE_REVOKE,
    name: '撤销特殊覆盖授权',
    moduleName: 'coordinator',
    action: 'override:revoke',
    description: '撤销特殊覆盖授权并重算资格',
  },
  {
    code: PermissionCode.AUDIT_LOG_READ,
    name: '查看审计日志',
    moduleName: 'audit',
    action: 'log:read',
    description: '分页查询操作审计记录（只读，不提供修改与删除接口）',
  },
  {
    code: PermissionCode.GRADUATION_BATCH_READ,
    name: '查看毕业批次',
    moduleName: 'graduation',
    action: 'batch:read',
    description: '查询毕业批次列表与详情',
  },
  {
    code: PermissionCode.GRADUATION_BATCH_CREATE,
    name: '创建毕业批次',
    moduleName: 'graduation',
    action: 'batch:create',
    description: '创建毕业批次（仅全校范围管理员）',
  },
  {
    code: PermissionCode.GRADUATION_BATCH_TRANSITION,
    name: '流转毕业批次状态',
    moduleName: 'graduation',
    action: 'batch:transition',
    description: '按 DRAFT → UPCOMING → ACTIVE → COMPLETED → ARCHIVED 流转批次状态',
  },
  {
    code: PermissionCode.GRADUATION_BATCH_STUDENT_READ,
    name: '查看批次学生名单',
    moduleName: 'graduation',
    action: 'batch-student:read',
    description: '查询授权范围内批次的学生参与关系与导入历史',
  },
  {
    code: PermissionCode.GRADUATION_BATCH_DELETE,
    name: '删除与恢复毕业批次',
    moduleName: 'graduation',
    action: 'batch:delete',
    description: '将批次移入回收站、恢复或从回收站永久删除',
  },
  {
    code: PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT,
    name: '导入批次学生名单',
    moduleName: 'graduation',
    action: 'batch-student:import',
    description: '上传名单文件、预览校验并确认写入批次学生参与关系',
  },
  {
    code: PermissionCode.SUPERVISION_READ,
    name: '查看师生指导关系',
    moduleName: 'supervision',
    action: 'assignment:read',
    description: '查询授权范围内的指导教师关系与变更历史',
  },
  {
    code: PermissionCode.SUPERVISION_ASSIGN,
    name: '建立师生指导关系',
    moduleName: 'supervision',
    action: 'assignment:assign',
    description: '手动或导入建立指导关系，来源与操作人必须留痕',
  },
  {
    code: PermissionCode.SUPERVISION_REVOKE,
    name: '撤销师生指导关系',
    moduleName: 'supervision',
    action: 'assignment:revoke',
    description: '撤销指导关系并写入不可变历史',
  },
  {
    code: PermissionCode.SUPERVISION_REASSIGN,
    name: '改派指导教师',
    moduleName: 'supervision',
    action: 'assignment:reassign',
    description: '显式撤销原关系后建立新关系，必须填写原因',
  },
  {
    code: PermissionCode.GRADUATION_TOPIC_READ,
    name: '查看毕业设计课题',
    moduleName: 'graduation',
    action: 'topic:read',
    description: '查看课题库与本人可见范围内的选题记录',
  },
  {
    code: PermissionCode.GRADUATION_TOPIC_CREATE,
    name: '创建课题',
    moduleName: 'graduation',
    action: 'topic:create',
    description: '教师创建课题草稿并维护课题库；学生选题申请在后续阶段使用独立权限',
  },
  {
    code: PermissionCode.GRADUATION_TOPIC_REVIEW,
    name: '审核课题',
    moduleName: 'graduation',
    action: 'topic:review',
    description: '审核选题申请，操作必须审计留痕',
  },
  {
    code: PermissionCode.GRADUATION_PROGRESS_READ,
    name: '查看毕业设计进度',
    moduleName: 'graduation',
    action: 'progress:read',
    description: '查看本人或所负责学生的毕业设计阶段进度',
  },
  {
    code: PermissionCode.GRADUATION_MATERIAL_READ,
    name: '查看过程材料',
    moduleName: 'graduation',
    action: 'material:read',
    description: '查看开题、中期、论文终稿等材料元数据与授权后的私有文件',
  },
  {
    code: PermissionCode.GRADUATION_MATERIAL_UPLOAD,
    name: '上传过程材料',
    moduleName: 'graduation',
    action: 'material:upload',
    description: '在业务模块授权后上传本人材料文件',
  },
  {
    code: PermissionCode.GRADUATION_MATERIAL_REVIEW,
    name: '审核过程材料',
    moduleName: 'graduation',
    action: 'material:review',
    description: '对分配范围内的材料执行通过/驳回与意见填写',
  },
  {
    code: PermissionCode.GRADUATION_DEFENSE_READ,
    name: '查看答辩安排',
    moduleName: 'graduation',
    action: 'defense:read',
    description: '查看本人或所负责学生范围内的答辩安排',
  },
  {
    code: PermissionCode.GRADUATION_DEFENSE_MANAGE,
    name: '管理答辩安排',
    moduleName: 'graduation',
    action: 'defense:manage',
    description: '维护答辩场次、时间与评委分配',
  },
  {
    code: PermissionCode.GRADUATION_GRADE_READ,
    name: '查看毕业设计成绩',
    moduleName: 'graduation',
    action: 'grade:read',
    description: '查看本人或所负责学生范围内的成绩',
  },
  {
    code: PermissionCode.GRADUATION_GRADE_WRITE,
    name: '录入毕业设计成绩',
    moduleName: 'graduation',
    action: 'grade:write',
    description: '录入/修改成绩，必须审计留痕',
  },
  {
    code: PermissionCode.SELECTION_ROUND_READ,
    name: '查看选择轮次与参与范围',
    moduleName: 'selection',
    action: 'round:read',
    description: '按组织范围查看选择轮次时间配置与参与学生名单',
  },
  {
    code: PermissionCode.SELECTION_ROUND_MANAGE,
    name: '配置选择轮次与参与范围',
    moduleName: 'selection',
    action: 'round:manage',
    description: '配置轮次时间、显式参与学生及选择模式，并锁定参与范围',
  },
  {
    code: PermissionCode.SELECTION_PARTICIPATION_UNLOCK,
    name: '解锁参与范围',
    moduleName: 'selection',
    action: 'participation:unlock',
    description: '对已锁定的参与范围特殊解锁，必须填写原因并审计留痕',
  },
  {
    code: PermissionCode.SELECTION_PREFERENCE_SUBMIT,
    name: '填报与提交志愿',
    moduleName: 'selection',
    action: 'preference:submit',
    description: '学生填报、调整或撤回本人志愿，少于 3 个志愿须风险知情确认',
  },
  {
    code: PermissionCode.SELECTION_PREFERENCE_UNLOCK,
    name: '解锁学生志愿',
    moduleName: 'selection',
    action: 'preference:unlock',
    description: '对已锁定志愿特殊解锁，必须填写原因并审计与历史留痕',
  },
  {
    code: PermissionCode.SELECTION_COORDINATE,
    name: '协调匹配结果',
    moduleName: 'selection',
    action: 'coordinate',
    description: '院系管理员维护匹配建议采纳决定与发布前协调',
  },
  {
    code: PermissionCode.SELECTION_PUBLISH,
    name: '批次统一发布选题结果',
    moduleName: 'selection',
    action: 'publish',
    description: '全员有明确终态决定后批次统一发布并建立正式分配与指导关系',
  },
  {
    code: PermissionCode.SELECTION_ADJUSTMENT_PROPOSE,
    name: '提出与确认人工调剂',
    moduleName: 'selection',
    action: 'adjustment:propose',
    description: '院系管理员提出调剂方案并进行管理员最终确认',
  },
  {
    code: PermissionCode.SELECTION_ADJUSTMENT_CONFIRM,
    name: '调剂双方确认',
    moduleName: 'selection',
    action: 'adjustment:confirm',
    description: '学生本人或目标指导教师对人工调剂方案进行确认或拒绝',
  },
  {
    code: PermissionCode.SELECTION_MATCH_RUN,
    name: '运行匹配建议',
    moduleName: 'selection',
    action: 'match:run',
    description: '在教师拟接收截止后运行稳定匹配建议并保存输入/输出快照',
  },
  {
    code: PermissionCode.SELECTION_SHORTLIST_MANAGE,
    name: '维护拟接收名单',
    moduleName: 'selection',
    action: 'shortlist:manage',
    description: '教师对本人课题的申请学生进行拟接收选择与排序，自动保存名单',
  },
  {
    code: PermissionCode.SYSTEM_SETTING_READ,
    name: '查看系统设置',
    moduleName: 'system',
    action: 'setting:read',
    description: '查看存储方式等系统级配置及可用性',
  },
  {
    code: PermissionCode.SYSTEM_SETTING_UPDATE,
    name: '修改系统设置',
    moduleName: 'system',
    action: 'setting:update',
    description: '修改存储方式等系统级配置，操作必须审计留痕',
  },
  {
    code: PermissionCode.SYSTEM_FILE_READ,
    name: '查看文件记录',
    moduleName: 'system',
    action: 'file:read',
    description: '查看文件对象的上传记录、存储位置与状态',
  },
  {
    code: PermissionCode.SYSTEM_FILE_DELETE,
    name: '删除文件记录',
    moduleName: 'system',
    action: 'file:delete',
    description: '删除文件记录对应的物理对象，仍被业务引用时禁止删除',
  },
] as const

/**
 * 角色 → 默认菜单（只写 PAGE 编码）
 *
 * 授权原则：菜单只决定入口可见性，不代表任何 API 或数据范围授权。
 */
export const ROLE_MENU_CODES: Readonly<Record<RoleCode, readonly string[]>> = {
  PLATFORM_SUPER_ADMIN: [
    'DASHBOARD',
    'USER_ACCOUNTS',
    'ROLE_ASSIGNMENTS',
    'ORGANIZATION_TREE',
    'AUDIT_LOGS',
    'STORAGE_SETTINGS',
    'FILE_RECORDS',
    'MY_PROFILE',
  ],
  SCHOOL_ADMIN: [
    'DASHBOARD',
    'USER_ACCOUNTS',
    'STUDENT_PROFILES',
    'STAFF_PROFILES',
    'GRADUATION_BATCHES',
    'GRADUATION_BATCH_RECYCLE_BIN',
    'TOPIC_CENTER',
    'TOPIC_REVIEW',
    'SELECTION_ADMIN_ROUNDS',
    'SELECTION_ADMIN_BOARD',
    'ROLE_ASSIGNMENTS',
    'ORGANIZATION_TREE',
    'CLASS_DUTIES',
    'COUNSELOR_ASSIGNMENTS',
    'COORDINATOR_ASSIGNMENTS',
    'AUDIT_LOGS',
    'STORAGE_SETTINGS',
    'FILE_RECORDS',
    'MY_PROFILE',
  ],
  DEPARTMENT_ADMIN: [
    'DASHBOARD',
    'USER_ACCOUNTS',
    'STUDENT_PROFILES',
    'STAFF_PROFILES',
    'GRADUATION_BATCHES',
    'TOPIC_CENTER',
    'TOPIC_REVIEW',
    'SELECTION_ADMIN_ROUNDS',
    'SELECTION_ADMIN_BOARD',
    'ROLE_ASSIGNMENTS',
    'ORGANIZATION_TREE',
    'CLASS_DUTIES',
    'COUNSELOR_ASSIGNMENTS',
    'MY_PROFILE',
  ],
  MAJOR_ADMIN: [
    'DASHBOARD',
    'USER_ACCOUNTS',
    'STUDENT_PROFILES',
    'GRADUATION_BATCHES',
    'TOPIC_CENTER',
    'SELECTION_ADMIN_ROUNDS',
    'SELECTION_ADMIN_BOARD',
    'ROLE_ASSIGNMENTS',
    'ORGANIZATION_TREE',
    'MY_PROFILE',
  ],
  CLASS_COORDINATOR: ['DASHBOARD', 'MY_CLASSES', 'MY_PROFILE'],
  TEACHER: [
    'DASHBOARD',
    'MY_CLASS_DUTIES',
    'TOPIC_CENTER',
    'TOPIC_MY',
    'SELECTION_APPLICATIONS',
    'SELECTION_ADJUSTMENTS',
    'MY_PROFILE',
  ],
  STUDENT: [
    'DASHBOARD',
    'TOPIC_CENTER',
    'SELECTION_PREFERENCE',
    'SELECTION_ADJUSTMENTS',
    'MY_PROFILE',
  ],
} as const

/**
 * 角色 → 功能权限
 *
 * 说明：
 * - 平台超管只负责系统维护，不获得学校业务权限，且 Seed 不创建其账号；
 * - 协管 / 教师 / 学生当前没有独立管理接口，数据权限依赖业务关系，Phase 2 起追加。
 */
export const ROLE_PERMISSION_CODES: Readonly<Record<RoleCode, readonly PermissionCode[]>> = {
  PLATFORM_SUPER_ADMIN: [
    PermissionCode.RBAC_ROLE_READ,
    PermissionCode.ORGANIZATION_READ,
    PermissionCode.ROLE_ASSIGNMENT_READ,
    PermissionCode.ROLE_ASSIGNMENT_ASSIGN,
    PermissionCode.ROLE_ASSIGNMENT_REVOKE,
    PermissionCode.USER_READ,
    PermissionCode.USER_UPDATE,
    PermissionCode.AUDIT_LOG_READ,
    PermissionCode.SYSTEM_SETTING_READ,
    PermissionCode.SYSTEM_SETTING_UPDATE,
    PermissionCode.SYSTEM_FILE_READ,
    PermissionCode.SYSTEM_FILE_DELETE,
  ],
  SCHOOL_ADMIN: [
    PermissionCode.RBAC_ROLE_READ,
    PermissionCode.ROLE_ASSIGNMENT_READ,
    PermissionCode.ROLE_ASSIGNMENT_ASSIGN,
    PermissionCode.ROLE_ASSIGNMENT_REVOKE,
    PermissionCode.ORGANIZATION_READ,
    PermissionCode.ORGANIZATION_CREATE,
    PermissionCode.ORGANIZATION_UPDATE,
    PermissionCode.USER_READ,
    PermissionCode.USER_CREATE,
    PermissionCode.USER_UPDATE,
    PermissionCode.STUDENT_PROFILE_READ,
    PermissionCode.STUDENT_PROFILE_CREATE,
    PermissionCode.STUDENT_PROFILE_UPDATE,
    PermissionCode.STUDENT_PROFILE_TRANSFER,
    PermissionCode.STUDENT_PROFILE_STATUS_UPDATE,
    PermissionCode.PERSONNEL_PROFILE_READ,
    PermissionCode.PERSONNEL_PROFILE_CREATE,
    PermissionCode.PERSONNEL_PROFILE_UPDATE,
    PermissionCode.TEACHER_PROFILE_READ,
    PermissionCode.TEACHER_PROFILE_CREATE,
    PermissionCode.TEACHER_PROFILE_UPDATE,
    PermissionCode.TEACHER_PROFILE_STATUS_UPDATE,
    PermissionCode.CLASS_DUTY_READ,
    PermissionCode.CLASS_DUTY_ASSIGN,
    PermissionCode.CLASS_DUTY_REVOKE,
    PermissionCode.COUNSELOR_READ,
    PermissionCode.COUNSELOR_ASSIGN,
    PermissionCode.COUNSELOR_REVOKE,
    PermissionCode.COORDINATOR_OVERRIDE_READ,
    PermissionCode.COORDINATOR_OVERRIDE_GRANT,
    PermissionCode.COORDINATOR_OVERRIDE_REVOKE,
    PermissionCode.AUDIT_LOG_READ,
    PermissionCode.GRADUATION_BATCH_READ,
    PermissionCode.GRADUATION_BATCH_CREATE,
    PermissionCode.GRADUATION_BATCH_TRANSITION,
    PermissionCode.GRADUATION_BATCH_STUDENT_READ,
    PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT,
    PermissionCode.GRADUATION_BATCH_DELETE,
    PermissionCode.SUPERVISION_READ,
    PermissionCode.SUPERVISION_ASSIGN,
    PermissionCode.SUPERVISION_REVOKE,
    PermissionCode.SUPERVISION_REASSIGN,
    PermissionCode.GRADUATION_TOPIC_READ,
    PermissionCode.GRADUATION_TOPIC_CREATE,
    PermissionCode.GRADUATION_TOPIC_REVIEW,
    PermissionCode.GRADUATION_PROGRESS_READ,
    PermissionCode.GRADUATION_MATERIAL_READ,
    PermissionCode.GRADUATION_MATERIAL_UPLOAD,
    PermissionCode.GRADUATION_MATERIAL_REVIEW,
    PermissionCode.GRADUATION_DEFENSE_READ,
    PermissionCode.GRADUATION_DEFENSE_MANAGE,
    PermissionCode.GRADUATION_GRADE_READ,
    PermissionCode.GRADUATION_GRADE_WRITE,
    PermissionCode.SELECTION_ROUND_READ,
    PermissionCode.SELECTION_ROUND_MANAGE,
    PermissionCode.SELECTION_PARTICIPATION_UNLOCK,
    PermissionCode.SELECTION_PREFERENCE_UNLOCK,
    PermissionCode.SELECTION_PREFERENCE_SUBMIT,
    PermissionCode.SELECTION_SHORTLIST_MANAGE,
    PermissionCode.SELECTION_MATCH_RUN,
    PermissionCode.SELECTION_COORDINATE,
    PermissionCode.SELECTION_PUBLISH,
    PermissionCode.SELECTION_ADJUSTMENT_PROPOSE,
    PermissionCode.SELECTION_ADJUSTMENT_CONFIRM,
    PermissionCode.SYSTEM_SETTING_READ,
    PermissionCode.SYSTEM_SETTING_UPDATE,
    PermissionCode.SYSTEM_FILE_READ,
    PermissionCode.SYSTEM_FILE_DELETE,
  ],
  DEPARTMENT_ADMIN: [
    PermissionCode.RBAC_ROLE_READ,
    PermissionCode.ROLE_ASSIGNMENT_READ,
    PermissionCode.ROLE_ASSIGNMENT_ASSIGN,
    PermissionCode.ROLE_ASSIGNMENT_REVOKE,
    PermissionCode.ORGANIZATION_READ,
    PermissionCode.ORGANIZATION_CREATE,
    PermissionCode.ORGANIZATION_UPDATE,
    PermissionCode.USER_READ,
    PermissionCode.USER_CREATE,
    PermissionCode.USER_UPDATE,
    PermissionCode.STUDENT_PROFILE_READ,
    PermissionCode.STUDENT_PROFILE_CREATE,
    PermissionCode.STUDENT_PROFILE_UPDATE,
    PermissionCode.STUDENT_PROFILE_TRANSFER,
    PermissionCode.STUDENT_PROFILE_STATUS_UPDATE,
    PermissionCode.PERSONNEL_PROFILE_READ,
    PermissionCode.PERSONNEL_PROFILE_CREATE,
    PermissionCode.PERSONNEL_PROFILE_UPDATE,
    PermissionCode.TEACHER_PROFILE_READ,
    PermissionCode.TEACHER_PROFILE_CREATE,
    PermissionCode.TEACHER_PROFILE_UPDATE,
    PermissionCode.TEACHER_PROFILE_STATUS_UPDATE,
    PermissionCode.CLASS_DUTY_READ,
    PermissionCode.CLASS_DUTY_ASSIGN,
    PermissionCode.CLASS_DUTY_REVOKE,
    PermissionCode.COUNSELOR_READ,
    PermissionCode.COUNSELOR_ASSIGN,
    PermissionCode.COUNSELOR_REVOKE,
    PermissionCode.GRADUATION_BATCH_READ,
    PermissionCode.GRADUATION_BATCH_STUDENT_READ,
    PermissionCode.GRADUATION_BATCH_STUDENT_IMPORT,
    PermissionCode.SUPERVISION_READ,
    PermissionCode.SUPERVISION_ASSIGN,
    PermissionCode.SUPERVISION_REVOKE,
    PermissionCode.SUPERVISION_REASSIGN,
    PermissionCode.GRADUATION_TOPIC_READ,
    PermissionCode.GRADUATION_TOPIC_REVIEW,
    PermissionCode.GRADUATION_PROGRESS_READ,
    PermissionCode.GRADUATION_MATERIAL_READ,
    PermissionCode.GRADUATION_MATERIAL_REVIEW,
    PermissionCode.GRADUATION_DEFENSE_READ,
    PermissionCode.GRADUATION_GRADE_READ,
    PermissionCode.SELECTION_ROUND_READ,
    PermissionCode.SELECTION_ROUND_MANAGE,
    PermissionCode.SELECTION_PARTICIPATION_UNLOCK,
    PermissionCode.SELECTION_PREFERENCE_UNLOCK,
    PermissionCode.SELECTION_MATCH_RUN,
    PermissionCode.SELECTION_COORDINATE,
    PermissionCode.SELECTION_PUBLISH,
    PermissionCode.SELECTION_ADJUSTMENT_PROPOSE,
  ],
  MAJOR_ADMIN: [
    PermissionCode.RBAC_ROLE_READ,
    PermissionCode.ROLE_ASSIGNMENT_READ,
    PermissionCode.ROLE_ASSIGNMENT_ASSIGN,
    PermissionCode.ROLE_ASSIGNMENT_REVOKE,
    PermissionCode.ORGANIZATION_READ,
    PermissionCode.ORGANIZATION_CREATE,
    PermissionCode.ORGANIZATION_UPDATE,
    PermissionCode.USER_READ,
    PermissionCode.STUDENT_PROFILE_READ,
    PermissionCode.STUDENT_PROFILE_CREATE,
    PermissionCode.STUDENT_PROFILE_UPDATE,
    PermissionCode.STUDENT_PROFILE_TRANSFER,
    PermissionCode.STUDENT_PROFILE_STATUS_UPDATE,
    PermissionCode.GRADUATION_BATCH_READ,
    PermissionCode.GRADUATION_BATCH_STUDENT_READ,
    PermissionCode.SUPERVISION_READ,
    PermissionCode.GRADUATION_TOPIC_READ,
    PermissionCode.GRADUATION_PROGRESS_READ,
    PermissionCode.GRADUATION_MATERIAL_READ,
    PermissionCode.GRADUATION_DEFENSE_READ,
    PermissionCode.GRADUATION_GRADE_READ,
    PermissionCode.SELECTION_ROUND_READ,
  ],
  // 协管员只看进度：按规格不得查看论文正文/附件、不得审核/代提交/改成绩
  CLASS_COORDINATOR: [PermissionCode.GRADUATION_PROGRESS_READ],
  // 教师按 ASSIGNED 范围访问自己指导的学生；评阅材料需显式分配
  TEACHER: [
    PermissionCode.GRADUATION_TOPIC_READ,
    PermissionCode.GRADUATION_TOPIC_CREATE,
    PermissionCode.GRADUATION_TOPIC_REVIEW,
    PermissionCode.SELECTION_SHORTLIST_MANAGE,
    PermissionCode.SELECTION_ADJUSTMENT_CONFIRM,
    PermissionCode.GRADUATION_PROGRESS_READ,
    PermissionCode.GRADUATION_MATERIAL_READ,
    PermissionCode.GRADUATION_MATERIAL_REVIEW,
    PermissionCode.GRADUATION_DEFENSE_READ,
    PermissionCode.GRADUATION_GRADE_READ,
  ],
  // 学生按 SELF 范围访问自己的毕业设计
  STUDENT: [
    PermissionCode.GRADUATION_TOPIC_READ,
    PermissionCode.GRADUATION_PROGRESS_READ,
    PermissionCode.GRADUATION_MATERIAL_READ,
    PermissionCode.GRADUATION_MATERIAL_UPLOAD,
    PermissionCode.GRADUATION_DEFENSE_READ,
    PermissionCode.GRADUATION_GRADE_READ,
    PermissionCode.SELECTION_PREFERENCE_SUBMIT,
    PermissionCode.SELECTION_ADJUSTMENT_CONFIRM,
  ],
} as const
