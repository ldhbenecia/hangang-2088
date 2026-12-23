// 워커 빌드에서 BufferGeometry가 lookAt() 하나 때문에 끌고 오는 Object3D를 대신한다(vite.config.ts threeLite).
// 워커는 geometry.lookAt()을 쓰지 않는다. 쓰면 여기서 바로 실패한다
export class Object3D {
  lookAt(): never {
    throw new Error('city worker: BufferGeometry.lookAt() needs the real Object3D');
  }
}
