/*INTERIOR-DATA*/
/* Style E interior, plan metres (x east, y south), same frame as the site plan.
   Outer walls 0.25 m (one red brick, 25 x 12 x 6 cm), partitions 0.12 m (half brick).
   Rooms are clear internal sizes. Furniture uses common catalogue sizes. */
const INT={
 walls:{ // id:[x0,y0,x1,y1,height]
  N:[14.02,3,31.98,3.25,3.5],S:[17.8,8.75,31.98,9,3.5],E:[31.73,3.25,31.98,8.75,3.5],
  Wn:[14.02,3.25,14.27,9,3.5],Ws:[14.02,9,14.27,14.75,3.3],WgE:[17.55,8.75,17.8,15,3.3],WgS:[14.02,14.75,17.55,15,3.3],
  HL:[17.55,3.25,17.8,8.75,3.0],HW:[14.27,6.94,15.86,7.06,3.0],WP:[15.74,7.06,15.86,8.94,3.0],WK:[14.27,8.94,15.86,9.06,3.0],
  LE:[25.4,3.25,25.52,8.75,3.0],CB:[25.52,5.0,31.73,5.12,3.0],BB:[28.2,5.12,28.32,8.75,3.0],CBa:[29.32,3.25,29.44,5.0,3.0]},
 ext:['N','S','E','Wn','Ws','WgE','WgS'],
 // [wall, from, to, sill, head, type, hinge end 'a'|'b', swing side +1/-1 (towards +y or +x)]
 openings:[
  ['Wn',4.5,6.5,0,2.4,'glazed'],['Ws',11.7,12.9,1.05,2.25,'win'],
  ['N',19.0,20.4,.9,2.3,'win'],['N',26.0,26.8,1.5,2.3,'win'],['N',29.7,30.5,1.6,2.3,'win'],['E',6.4,7.6,1.5,2.3,'win'],
  ['S',18.38,19.58,0,2.3,'french','',1],['S',20.84,21.84,.9,2.3,'win'],['S',23.21,24.21,.9,2.3,'win'],['S',25.57,26.57,.9,2.3,'win'],['S',30.3,31.3,.9,2.3,'win'],
  ['WgE',9.35,10.25,0,2.2,'door','a',-1],['WgS',15.34,16.48,0,2.3,'french','',1],
  ['HL',4.2,5.6,0,2.4,'arch'],['HL',7.3,8.6,0,2.2,'open'],
  ['WP',7.55,8.35,0,2.1,'door','a',-1],['LE',3.45,4.35,0,2.1,'door','a',1],
  ['CB',25.6,26.4,0,2.1,'door','a',1],['CB',28.35,29.15,0,2.1,'door','a',1],['CBa',4.15,4.85,0,2.1,'door','b',1]],
 rooms:[ // clear internal rectangles
  {no:'01',name:'Entrance hall',r:[14.27,3.25,17.55,6.94],floor:'terracotta'},
  {no:'02',name:'Guest WC',r:[14.27,7.06,15.74,8.94],floor:'zellige'},
  {no:'03',name:'Passage',r:[15.86,7.06,17.55,8.94],floor:'terracotta'},
  {no:'04',name:'Kitchen',r:[14.27,9.06,17.55,14.75],floor:'encaustic'},
  {no:'05',name:'Living & dining',r:[17.8,3.25,25.4,8.75],floor:'terracotta'},
  {no:'06',name:'Corridor',r:[25.52,3.25,29.32,5.0],floor:'terracotta'},
  {no:'07',name:'Bathroom',r:[29.44,3.25,31.73,5.0],floor:'zellige'},
  {no:'08',name:'Bedroom 2',r:[25.52,5.12,28.2,8.75],floor:'timber'},
  {no:'09',name:'Main bedroom',r:[28.32,5.12,31.73,8.75],floor:'timber'}],
 // [room, item, x0, y0, sizeX, sizeY, height, kind, raised-from]
 furniture:[
  ['01','Coat cupboard',14.27,3.25,1.2,.6,2.2,'wood'],['01','Bench',16.2,3.25,1.2,.4,.45,'wood'],['01','Rug 160 × 230',15.1,4.4,1.6,2.3,.01,'rug'],
  ['02','WC',14.49,7.06,.36,.65,.4,'white'],['02','Basin',14.45,8.59,.45,.35,.85,'white'],
  ['04','Base units with sink & hob',14.27,9.06,.6,4.6,.9,'counter'],['04','Wall cupboards',14.27,9.06,.35,2.5,.7,'cab',1.45],['04','Wall cupboards',14.27,13.0,.35,.66,.7,'cab',1.45],
  ['04','Sink',14.37,12.0,.45,.6,.02,'steel',.9],['04','Hob',14.32,10.1,.5,.6,.02,'black',.9],
  ['04','Tall oven & pantry',16.95,10.45,.6,.6,2.2,'counter'],['04','Fridge',16.9,11.05,.65,.6,1.85,'steel'],['04','Base units',16.95,11.65,.6,1.8,.9,'counter'],
  ['04','Wall cupboards',17.2,11.65,.35,1.8,.7,'cab',1.45],
  ['05','Dining table 180 × 90',19.45,5.1,.9,1.8,.75,'table'],
  ['05','Chair',18.95,5.175,.45,.45,.9,'chairE'],['05','Chair',18.95,5.775,.45,.45,.9,'chairE'],['05','Chair',18.95,6.375,.45,.45,.9,'chairE'],
  ['05','Chair',20.4,5.175,.45,.45,.9,'chairW'],['05','Chair',20.4,5.775,.45,.45,.9,'chairW'],['05','Chair',20.4,6.375,.45,.45,.9,'chairW'],
  ['05','Sideboard',19.1,3.25,1.6,.45,.8,'wood'],['05','Rug 200 × 300',22.6,4.5,2.0,3.0,.01,'rug'],
  ['05','3-seat sofa',21.95,4.9,.95,2.2,.85,'sofaE'],['05','Coffee table',23.3,5.4,.6,1.2,.4,'table'],
  ['05','Armchair',23.2,3.6,.8,.85,.8,'armS'],['05','Armchair',23.2,7.55,.8,.85,.8,'armN'],
  ['05','Media unit',24.95,5.1,.45,1.8,.5,'wood'],['05','TV 55"',25.33,5.385,.05,1.23,.71,'black',1.0],
  ['06','Linen cupboard',27.1,3.25,1.8,.6,2.2,'wood'],
  ['07','WC',30.17,3.25,.36,.65,.4,'white'],['07','Basin',30.3,4.6,.5,.4,.85,'white'],['07','Walk-in shower',30.83,3.25,.9,1.75,.03,'shower'],
  ['08','Bed 120 × 200',27.0,5.12,1.2,2.05,.5,'bed'],['08','Bedside table',26.55,5.12,.4,.4,.5,'wood'],
  ['08','Wardrobe',27.2,8.15,1.0,.6,2.2,'wood'],['08','Desk',25.52,6.3,.5,1.0,.75,'table'],['08','Chair',26.05,6.575,.45,.45,.9,'chairW'],
  ['09','Bed 160 × 200',29.55,5.12,1.6,2.05,.5,'bed'],['09','Bedside table',29.15,5.12,.4,.4,.5,'wood'],['09','Bedside table',31.2,5.12,.4,.4,.5,'wood'],
  ['09','Wardrobe',28.42,8.15,1.5,.6,2.2,'wood']]
};
/*END-INTERIOR-DATA*/
