# Geometría modular. Los ejemplares comparten ramas, brotes y flores en ambos renderizadores.
def randvec(x,y,z):
    return Vector((R(-x,x),R(-y,y),R(-z,z)))
def florecer(p,size):
    upright=randvec(1,1,1).normalized()
    u=upright.orthogonal().normalized()*size
    v=upright.cross(u)
    a=R(0,tau)
    tone=pick(['Azalea','Flor','Flor','Nieve','Nieve','Flor'])
    start=len(V)
    V.append(p)
    for k in range(10):
        b=a+tau*k/10
        V.append(p+(u*cos(b)+v*sin(b))*(1 if k%2 else .65)+upright*R(0,size*.35))
    for k in range(10):
        tri=(start,start+1+k,start+1+(k+1)%10)
        face(tri,tone if k%4 else 'Azalea')
def racimo(p,q):
    rod(p,q,.013,.004,'Cedro',4)
    for i in range(9):
        a=p.lerp(q,R(.32,1))
        d=randvec(.13,.13,.16)
        b=a+d
        for k in range(3): florecer(b+randvec(.064,.064,.043),R(.026,.061))
        if i%2==0:
            rod(a,b,.005,.002,'Cedro',3)
            j=len(V); V.extend([a,b+randvec(.025,.025,.02),b+d*.56,b+randvec(.025,.025,.02)])
            face((j,j+1,j+2,j+3),pick(['Hoja','Carmín','Musgo']))
for variant in range(2):
    # Tronco irregular, raíces expuestas y ramificación a tres escalas.
    roots=Vector((.21,-.1,1.8))
    rod((0,0,-.35),roots,.38,.215,'Cedro',13)
    for j in range(8):
        a=tau*j/8
        rod((.08,0,R(.18,.8)),(1.06*cos(a),1.06*sin(a),-.08),.17,.024,'Cedro')
    for i in range(9):
        a=i*2.39996; r=R(2.4,4.35) if i<7 else R(.35,1.3)
        p=roots+randvec(.04,.04,.12)
        q=Vector((r*cos(a),r*sin(a),R(3.2,5.8) if i<7 else R(5.8,7.2)))
        mid=p.lerp(q,.49)+randvec(.44,.44,.51)
        rod(p,mid,.154,.095,'Cedro',8); rod(mid,q,.095,.035,'Cedro')
        for j in range(5):
            c=mid.lerp(q,R(.3,1))
            end=c+randvec(1.18,1.18,.87)+Vector((0,0,.47))
            rod(c,end,.036,.014,'Cedro',5)
            for k in range(4):
                t=end+randvec(.67,.67,.64)
                racimo(end,t)
    finish('Sakura'+str(variant))
# Malla de un cedro: ramas de sección variable, racimos de agujas y copa asimétrica.
def cedro():
    h=16
    rod((0,0,-2),(.16,0,h),.37,.024,'Cedro',24)
    for j in range(110):
        t=j/110; z=h*(.18+.81*t)
        r=(1-t)**.62*R(1.7,3.8)
        a=j*2.39996
        p=Vector((.16*t,0,z)); d=Vector((r*cos(a),r*sin(a),R(-.88,-.18)*r*.58))
        b=p+d
        rod(p,b,.058*(1-t)+.007,.005,'Cedro',6)
        for k in range(10):
            u=(k+.5)/10
            c=p+d*u
            for sign in (-1,1):
                f=Vector((-sin(a)*sign,cos(a)*sign,-.46))*R(.26,.65)*(1-u*.58)
                tip=c+f+d*.19
                for m in range(3):
                    at=c.lerp(tip,m*.26)
                    width=(1-.23*m)*.09
                    length=R(.13,.25)
                    horizontal=Vector((cos(a),sin(a),0))*width
                    down=Vector((0,0,-length))
                    k0=len(V)
                    V.extend([at,at+horizontal+down*.55,at+down+randvec(.05,.05,.04),at-horizontal+down*.55,at+(tip-c)*.62+down*.23])
                    mat=pick(['Acicula','Pino','Pino'])
                    for idx in range(4): face((k0+idx,k0+(idx+1)%4,k0+4),mat)
    finish('Cedral')
cedro()
for side in [-1,1]:
    for k in range(21):
        place('Cedral',side*R(10,17),k*2.4-18,-1,R(.73,1.39),R(-170,170))
for k in range(21):
    place('Cedral',k*2.4-25,R(25,34),-1,R(.78,1.37),R(-170,170))
box(0,0,-1.35,125,125,2.35,'Musgo')
finish('Sotobosque');place('Sotobosque',0,0)
# Pabellón entre los cedros.
for k in range(7):
    box(0,-3+k*.36,k*.135,9,.56,.14,'Roca')
box(0,1,.41,10,6,.86,'Roca')
box(0,1,2.38,8.36,3.54,3.28,'Cedro')
for i in range(-4,5):
    box(i*1.04,-1.25,2.6,.19,.19,3.54,'Laca')
    if i<4:
        box(i*1.04+.52,-.82,2.4,.91,.08,2.45,'Seda')
        for k in range(8): box(i*1.04+.14+k*.11,-.88,2.4,.021,.05,2.5,'Cedro')
        for k in range(10): box(i*1.04+.52,-.89,1.25+k*.25,.99,.05,.024,'Cedro')
roof(6.6,3.2,4.02,1.85)
box(0,-1.29,3.91,9.3,.27,.25,'Laca')
finish('Haiden');place('Haiden',0,21.2)
