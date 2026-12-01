// Every user-facing string lives here. Later tasks add keys to this object.
export const strings = {
  defaultName: 'My design',
  hoops: {
    small: 'Small',
    medium: 'Medium',
    oval: 'Large oval',
    maxi: 'Maxi',
    jumbo: 'Jumbo',
  },
  fabrics: {
    woven: 'Woven: denim, twill, canvas, quilting cotton',
    knit: 'T-shirt or stretchy knit',
    fleece: 'Hoodie or sweatshirt fleece',
    towel: 'Towel, terry or plush',
  },
  file: {
    openError: "Sorry, that file isn't a saved design from this app.",
  },
} as const;
