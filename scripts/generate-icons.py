"""Render the TrailTrace icon family. Requires Pillow; no app build step needed."""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / 'assets' / 'icons'
SCALE = 8
SIZE = 128 * SCALE

def scaled(points):
    return [(round(x * SCALE), round(y * SCALE)) for x, y in points]

def cubic(a, b, c, d):
    return [tuple((1-t)**3*a[j] + 3*(1-t)**2*t*b[j] + 3*(1-t)*t*t*c[j] + t**3*d[j] for j in (0, 1)) for t in [i / 60 for i in range(61)]]

canvas = Image.new('RGB', (SIZE, SIZE))
draw = ImageDraw.Draw(canvas)
for y in range(SIZE):
    t = y / (SIZE - 1)
    color = tuple(round(a + (b-a)*t) for a, b in zip((33,156,221), (169,227,251)))
    draw.line([(0,y),(SIZE,y)], fill=color)
for points, color in [([(-12,84),(37,43),(67,71),(99,46),(140,80),(140,140),(-12,140)], '#d8f2fc'), ([(-10,106),(36,76),(65,96),(101,68),(140,96),(140,136),(-10,136)], '#79c9ed'), ([(0,121),(32,105),(68,118),(106,94),(137,110),(137,130),(0,130)], '#36a8db')]:
    draw.polygon(scaled(points), fill=color)
route = [(30,100),(59,100)] + cubic((59,100),(83,100),(85,72),(66,72)) + [(51,72)] + cubic((51,72),(33,72),(33,48),(52,48)) + [(84,48)]
for width, color in [(13,'white'),(7,'#f58a35')]:
    draw.line(scaled(route), fill=color, width=width*SCALE, joint='curve')
    for x,y in [route[0],route[-1]]:
        r=width/2
        draw.ellipse(((x-r)*SCALE,(y-r)*SCALE,(x+r)*SCALE,(y+r)*SCALE),fill=color)
for r,color in [(8,'white'),(4,'#0781bd')]:
    draw.ellipse(((30-r)*SCALE,(100-r)*SCALE,(30+r)*SCALE,(100+r)*SCALE),fill=color)
for radius, bottom, color in [(19,63,'white'),(15,58,'#f58a35')]:
    x,y=85,34
    points=cubic((x+radius,y),(x+radius,y+radius*.7),(x,bottom),(x,bottom))
    points+=cubic((x,bottom),(x,bottom),(x-radius,y+radius*.7),(x-radius,y))
    points+=cubic((x-radius,y),(x-radius,y-radius*1.333),(x+radius,y-radius*1.333),(x+radius,y))
    draw.polygon(scaled(points),fill=color)
draw.ellipse((79*SCALE,28*SCALE,91*SCALE,40*SCALE),fill='white')
mask=Image.new('L',(SIZE,SIZE)); ImageDraw.Draw(mask).rounded_rectangle((0,0,SIZE-1,SIZE-1),radius=29*SCALE,fill=255)
rounded=canvas.convert('RGBA'); rounded.putalpha(mask)
OUT.mkdir(parents=True,exist_ok=True)
for name,size in [('android-chrome-192x192.png',192),('android-chrome-512x512.png',512),('apple-touch-icon.png',180),('favicon-32x32.png',32),('favicon-16x16.png',16)]:
    source=canvas if name=='apple-touch-icon.png' else rounded
    source.resize((size,size),Image.Resampling.LANCZOS).save(OUT/name)
rounded.resize((64,64),Image.Resampling.LANCZOS).save(OUT/'favicon.ico',sizes=[(16,16),(32,32),(48,48),(64,64)])
# Keep the entire glyph inside the maskable icon's central safe area.
maskable=Image.new('RGB',(512,512),'#219cdd')
inner=rounded.resize((352,352),Image.Resampling.LANCZOS)
maskable.paste(inner,(80,80),inner)
maskable.save(OUT/'maskable-512.png')
