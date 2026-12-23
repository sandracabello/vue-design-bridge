const euro = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })

export const formatPrice = (value: number) => euro.format(value)
