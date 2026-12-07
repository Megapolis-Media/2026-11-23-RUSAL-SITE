export function createAdminSupport() {
  const get = id => document.getElementById(id)
  const list = get('admin-support-tickets')
  get('admin-support-filter').closest('.admin-row').hidden = true
  get('admin-support-more').hidden = true
  get('admin-support-empty').hidden = true
  return {
    activate() {
      list.replaceChildren()
      get('admin-support-status').textContent = 'Гостевые обращения поступают в центральную поддержку Megapolis Media. Для просмотра и ответов откройте панель поддержки и войдите под учётной записью сотрудника.'
    },
    reset() {
      list.replaceChildren()
      get('admin-support-status').textContent = ''
    },
  }
}
