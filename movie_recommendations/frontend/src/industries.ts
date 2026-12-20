export type IndustryOption = {
  id: string
  label: string
  subtitle: string
}

export const INDUSTRY_OPTIONS: IndustryOption[] = [
  { id: 'Hindi (Bollywood)', label: 'Hindi (Bollywood)', subtitle: 'Hindi cinema' },
  { id: 'Telugu', label: 'Telugu', subtitle: 'Tollywood' },
  { id: 'Tamil', label: 'Tamil', subtitle: 'Kollywood' },
  { id: 'Malayalam', label: 'Malayalam', subtitle: 'Mollywood' },
  { id: 'Kannada', label: 'Kannada', subtitle: 'Sandalwood' },
  { id: 'Marathi', label: 'Marathi', subtitle: 'Marathi cinema' },
  { id: 'Bengali', label: 'Bengali', subtitle: 'Bengali cinema' },
  { id: 'Punjabi', label: 'Punjabi', subtitle: 'Punjabi cinema' },
  { id: 'Gujarati', label: 'Gujarati', subtitle: 'Gujarati cinema' },
  { id: 'Hollywood', label: 'Hollywood', subtitle: 'English / US cinema' },
  { id: 'Korean', label: 'Korean', subtitle: 'Korean cinema' },
  { id: 'Japanese', label: 'Japanese', subtitle: 'Japanese cinema' },
  { id: 'Russian', label: 'Russian', subtitle: 'Russian cinema' },
  { id: 'World Cinema', label: 'World Cinema', subtitle: 'International cinema' },
]

export function calculateAgeYears(isoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null
  const [year, month, day] = isoDate.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    Number.isNaN(parsed.getTime())
    || parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    return null
  }
  const now = new Date()
  const todayYear = now.getFullYear()
  const todayMonth = now.getMonth() + 1
  const todayDay = now.getDate()
  if (year < 1900 || year > todayYear || (year === todayYear && (month > todayMonth || (month === todayMonth && day >= todayDay)))) {
    return null
  }
  let age = todayYear - year
  if (todayMonth < month || (todayMonth === month && todayDay < day)) {
    age -= 1
  }
  return age
}
